import { useRef, useState, type FormEvent } from 'react';
import type { App } from '@modelcontextprotocol/ext-apps';
import { ExternalLink, KeyRound } from 'lucide-react';
import { callStructuredTool } from './api.js';

export function KeySettings({
  app,
  notice,
  onBack,
  onSaved,
}: {
  app: App | null;
  notice?: string;
  onBack?: () => void;
  onSaved: () => void;
}) {
  const field = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = field.current;
    if (!app || !input || busy) return;

    const plaintext = input.value.trim();
    if (!/^[!-~]{1,256}$/.test(plaintext)) {
      setError('Enter your Linear Personal API key.');
      return;
    }
    setBusy(true);
    setError('');
    setSaved(false);
    try {
      if (!globalThis.crypto?.subtle) throw new Error('Reopen Linear Board in Codex desktop to enter the key.');
      const { publicKey } = await callStructuredTool<{ publicKey: JsonWebKey }>(app, 'linear_key_setup', {});
      const key = await crypto.subtle.importKey(
        'jwk', publicKey, { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt'],
      );
      const ciphertext = await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, key, new TextEncoder().encode(plaintext));
      const encryptedKey = btoa(String.fromCharCode(...new Uint8Array(ciphertext)));
      await callStructuredTool<{ saved: boolean }>(app, 'linear_key_setup', { encryptedKey });
      input.value = '';
      setSaved(true);
      onSaved();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save the key. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="app-shell center-state">
      <form className="setup-card" onSubmit={save} aria-busy={busy}>
        <div className="brand-mark">
          <KeyRound size={16} aria-hidden="true" />
          <span>{onBack ? 'Change Linear API key' : 'Linear API key'}</span>
        </div>
        {notice && <p>{notice}</p>}
        {onBack && <p>Your saved key is replaced after Linear verifies the new one.</p>}
        <label htmlFor="linear-api-key">Linear Personal API Key</label>
        <input
          ref={field}
          id="linear-api-key"
          type="password"
          className="control-input"
          autoComplete="off"
          spellCheck={false}
          required
          maxLength={256}
          disabled={!app || busy}
        />
        {error && <p role="alert">{error}</p>}
        {saved && <p role="status">Linear key saved.</p>}
        <div className="setup-actions">
          <button type="submit" className="btn btn-primary" disabled={!app || busy}>
            {busy ? 'Checking key…' : 'Save key'}
          </button>
          {app?.getHostCapabilities()?.openLinks && (
            <button
              type="button"
              className="btn"
              onClick={() => app.openLink({ url: 'https://linear.app/settings/account/security' })}
            >
              <ExternalLink size={13} />
              Manage keys in Linear
            </button>
          )}
          {onBack && (
            <button type="button" className="btn" onClick={onBack} disabled={busy}>
              Back to board
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
