'use client';

import { normalizeTotpCode, type RecoveryCodesDto, type TotpSetupDto } from '@ap/shared';
import QRCode from 'qrcode';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { ApiError, api } from '@/lib/api';
import { Alert, Button, CopyButton, cx, Field, Input, Spinner } from './ui';

/** Kod QR jako obrazek SVG (data URL; CSP pozwala na img-src data:). */
export function QrImage({
  text,
  size = 176,
  alt = 'Kod QR do aplikacji uwierzytelniającej',
}: {
  text: string;
  size?: number;
  alt?: string;
}) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    QRCode.toString(text, {
      type: 'svg',
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#172b4d', light: '#ffffff' },
    })
      .then((svg) => live && setSrc(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`))
      .catch(() => live && setSrc(null));
    return () => {
      live = false;
    };
  }, [text]);
  return (
    <div
      className="grid shrink-0 place-items-center rounded-lg border border-line bg-white p-2"
      style={{ width: size, height: size }}
    >
      {src ? (
        // biome-ignore lint/performance/noImgElement: lokalny data URL, next/image nic tu nie daje
        <img src={src} alt={alt} width={size - 16} height={size - 16} />
      ) : (
        <Spinner />
      )}
    </div>
  );
}

const group = (s: string) => s.match(/.{1,4}/g)?.join(' ') ?? s;

/**
 * Włączanie TOTP: kod QR (albo sekret do wpisania), potwierdzenie pierwszym kodem.
 * Po sukcesie zwraca kody zapasowe do pokazania.
 */
export function TotpEnroll({ onEnabled }: { onEnabled: (codes: string[]) => void }) {
  const [setup, setSetup] = useState<TotpSetupDto | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [manual, setManual] = useState(false);

  const load = () => {
    setLoadError(null);
    setSetup(null);
    api<TotpSetupDto>('/auth/totp/setup', { method: 'POST' })
      .then(setSetup)
      .catch((e) => setLoadError(e instanceof ApiError ? e.message : 'Brak połączenia z serwerem.'));
  };
  // Jeden sekret na wejście w krok: StrictMode w trybie deweloperskim uruchamia efekty dwa razy,
  // a każdy POST /totp/setup podmienia sekret na serwerze (kod QR musiałby pasować do ostatniego).
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    load();
  });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api<RecoveryCodesDto>('/auth/totp/enable', { body: { code: normalizeTotpCode(code) } });
      onEnabled(r.codes);
    } catch (err) {
      const msg =
        err instanceof ApiError ? (err.fieldErrors.code ?? err.message) : 'Brak połączenia z serwerem.';
      setError(msg);
      // Pole zostaje wypełnione: przy błędzie kodu łatwiej poprawić cyfrę niż wpisać całość od nowa.
      // Sekret wygasł (15 min): pobieramy nowy kod QR.
      if (err instanceof ApiError && /wygasła/.test(err.message)) load();
    } finally {
      setBusy(false);
    }
  };

  if (loadError) return <Alert>{loadError}</Alert>;
  if (!setup)
    return (
      <div className="grid place-items-center py-10">
        <Spinner />
      </div>
    );
  return (
    <form onSubmit={submit} noValidate>
      <ol className="mb-4 space-y-1 text-[13px] text-sub">
        <li>
          1. Otwórz aplikację uwierzytelniającą (np. Google Authenticator, 1Password, Microsoft
          Authenticator).
        </li>
        <li>2. Zeskanuj kod QR albo wpisz klucz ręcznie.</li>
        <li>3. Wpisz 6-cyfrowy kod, który pokaże aplikacja.</li>
      </ol>
      <div className="mb-4 flex flex-col items-center gap-3">
        <QrImage text={setup.uri} />
        {manual ? (
          <div className="w-full rounded-md bg-soft p-3 text-center">
            <p className="mb-1 text-xs text-sub">Klucz (typ: oparty na czasie)</p>
            <p className="mb-2 font-mono text-sm break-all select-all">{group(setup.secret)}</p>
            <CopyButton text={setup.secret} label="Kopiuj klucz" variant="subtle" />
          </div>
        ) : (
          <button
            type="button"
            className="cursor-pointer text-[13px] text-blue hover:underline"
            onClick={() => setManual(true)}
          >
            Nie możesz zeskanować? Wpisz klucz ręcznie
          </button>
        )}
      </div>
      <Field label="Kod z aplikacji" error={error ?? undefined}>
        {(id, d) => (
          <Input
            id={id}
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="6 cyfr"
            maxLength={7}
            required
            value={code}
            onChange={(e) => setCode(e.target.value)}
            aria-invalid={!!error}
            aria-describedby={d}
            className="text-center font-mono text-lg tracking-[0.3em]"
          />
        )}
      </Field>
      <Button variant="primary" type="submit" className="h-10 w-full" busy={busy}>
        Włącz weryfikację dwuetapową
      </Button>
    </form>
  );
}

/** Kody zapasowe pokazane jeden raz: kopiowanie, pobranie i potwierdzenie zapisania. */
export function RecoveryCodes({
  codes,
  onConfirm,
  confirmLabel = 'Gotowe',
}: {
  codes: string[];
  onConfirm: () => void;
  confirmLabel?: string;
}) {
  const [saved, setSaved] = useState(false);
  const text = codes.join('\n');
  const download = () => {
    const blob = new Blob([`Agents Project – kody zapasowe\nKażdy kod działa jeden raz.\n\n${text}\n`], {
      type: 'text/plain',
    });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'agents-project-kody-zapasowe.txt';
    a.click();
    URL.revokeObjectURL(a.href);
    setSaved(true);
  };
  return (
    <div>
      <Alert tone="amber">
        Zapisz te kody w bezpiecznym miejscu (np. w menedżerze haseł). Każdy działa jeden raz, gdy nie masz
        dostępu do telefonu. Nie pokażemy ich ponownie.
      </Alert>
      <ul
        className="mb-3 grid grid-cols-2 gap-1.5 rounded-md bg-soft p-3 font-mono text-sm"
        aria-label="Kody zapasowe"
      >
        {codes.map((c) => (
          <li key={c} className="rounded bg-bg px-2 py-1 text-center select-all">
            {c}
          </li>
        ))}
      </ul>
      <div className="mb-4 flex flex-wrap gap-2">
        <CopyButton text={text} label="Kopiuj wszystkie" onCopied={() => setSaved(true)} />
        <Button onClick={download}>Pobierz .txt</Button>
      </div>
      <label className="mb-4 flex cursor-pointer items-start gap-2 text-[13px]">
        <input
          type="checkbox"
          className="mt-0.5 accent-[var(--blue)]"
          checked={saved}
          onChange={(e) => setSaved(e.target.checked)}
        />
        Zapisałem kody zapasowe w bezpiecznym miejscu
      </label>
      <Button variant="primary" className={cx('h-10 w-full')} disabled={!saved} onClick={onConfirm}>
        {confirmLabel}
      </Button>
    </div>
  );
}
