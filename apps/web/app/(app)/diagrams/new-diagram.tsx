'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Icons } from '@/components/icons';
import { Picker } from '@/components/picker';
import { Alert, Button, cx, Field, Input, Modal, RadioCards, Spinner } from '@/components/ui';
import { projectOptions } from '@/components/work';
import { ApiError } from '@/lib/api';
import { DIAGRAM_TEMPLATES, useCreateDiagram, useDiagramPreview, useIsDark } from '@/lib/diagrams';
import { useProjects } from '@/lib/queries';

type Source = 'empty' | 'template' | 'mermaid';

const EXAMPLE = `flowchart LR
  klient((Klient)) -->|wypełnia| form(Formularz)
  form --> v{Dane poprawne?}
  v -->|tak| api[POST /contact]
  v -.->|nie| err[Pokaż błędy]`;

/** Okno „Nowy diagram”: pusty, z szablonu albo z kodu Mermaid, z podglądem układu z serwera. */
export function NewDiagramDialog({
  open,
  onOpenChange,
  defaultProject,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  defaultProject: string;
}) {
  const router = useRouter();
  const projects = useProjects();
  const create = useCreateDiagram();
  const dark = useIsDark();
  const [title, setTitle] = useState('');
  const [project, setProject] = useState(defaultProject);
  const [source, setSource] = useState<Source>('template');
  const [template, setTemplate] = useState(DIAGRAM_TEMPLATES[0]!.id);
  const [code, setCode] = useState(EXAMPLE);
  // biome-ignore lint/correctness/useExhaustiveDependencies: tylko przy otwarciu okna
  useEffect(() => {
    if (open) {
      setTitle('');
      setProject(defaultProject);
      create.reset();
    }
  }, [open]);

  const mermaid =
    source === 'mermaid'
      ? code
      : source === 'template'
        ? (DIAGRAM_TEMPLATES.find((t) => t.id === template)?.mermaid ?? '')
        : null;
  const preview = useDiagramPreview(open ? mermaid : null, dark);
  const fieldErr = create.error instanceof ApiError ? create.error.fieldErrors : {};

  const submit = () =>
    create.mutate(
      {
        title:
          title.trim() ||
          (source === 'template' ? DIAGRAM_TEMPLATES.find((t) => t.id === template)!.label : 'Nowy diagram'),
        projectKey: project || null,
        ...(mermaid ? { mermaid } : {}),
      },
      {
        onSuccess: (d) => {
          onOpenChange(false);
          router.push(`/diagrams/${d.key}`);
        },
      },
    );

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="xl"
      icon={Icons.diagram}
      title="Nowy diagram"
      description="Węzły i połączenia; układ policzy serwer, potem możesz wszystko przesunąć."
      footerNote={
        <>
          Agent: <code>POST /api/v1/diagrams</code> z polem <code>mermaid</code> albo <code>doc</code>
        </>
      }
      footer={
        <>
          <Button variant="subtle" onClick={() => onOpenChange(false)}>
            Anuluj
          </Button>
          <Button
            variant="primary"
            busy={create.isPending}
            disabled={source === 'mermaid' && (!code.trim() || preview.isError)}
            onClick={submit}
          >
            Utwórz diagram
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="grid gap-x-4 sm:grid-cols-2">
          <Field label="Tytuł" error={fieldErr.title}>
            {(id, describedBy) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                value={title}
                autoFocus
                maxLength={200}
                placeholder="np. Przepływ formularza kontaktowego"
                onChange={(e) => setTitle(e.target.value)}
              />
            )}
          </Field>
          <Field label="Projekt" error={fieldErr.projectKey}>
            {(id) => (
              <Picker
                id={id}
                aria-label="Projekt"
                searchPlaceholder="Szukaj projektu…"
                value={project}
                onChange={setProject}
                options={[
                  { value: '', label: 'Bez projektu' },
                  ...projectOptions(projects.data?.filter((x) => x.status === 'active')),
                ]}
              />
            )}
          </Field>
        </div>
        <RadioCards<Source>
          legend="Początek"
          hideLegend
          columns={3}
          value={source}
          onChange={setSource}
          options={[
            { value: 'empty', label: 'Pusty', description: 'Zacznij od czystego płótna' },
            {
              value: 'template',
              label: 'Z szablonu',
              description: 'Schemat blokowy, architektura, mapa myśli',
            },
            {
              value: 'mermaid',
              label: 'Z kodu Mermaid',
              description: 'Wklej kod, np. od agenta lub z README',
            },
          ]}
        />
        {source !== 'empty' ? (
          <div className="grid gap-4 md:grid-cols-2">
            <div className="min-w-0">
              {source === 'template' ? (
                <fieldset>
                  <legend className="mb-1.5 text-xs font-semibold text-sub">Szablon</legend>
                  <div className="space-y-1.5">
                    {DIAGRAM_TEMPLATES.map((t) => (
                      <label
                        key={t.id}
                        className={cx(
                          'flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2',
                          template === t.id ? 'border-blue bg-bluebg' : 'border-line hover:bg-soft',
                        )}
                      >
                        <input
                          type="radio"
                          name="dg-template"
                          className="mt-0.5 accent-[var(--blue)]"
                          checked={template === t.id}
                          onChange={() => setTemplate(t.id)}
                        />
                        <span>
                          <span className="block text-sm font-medium">{t.label}</span>
                          <span className="block text-xs text-sub">{t.description}</span>
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              ) : (
                <label className="block">
                  <span className="mb-1.5 block text-xs font-semibold text-sub">Kod Mermaid (flowchart)</span>
                  <textarea
                    value={code}
                    spellCheck={false}
                    onChange={(e) => setCode(e.target.value)}
                    aria-invalid={preview.isError || undefined}
                    className="h-56 w-full resize-y rounded-[3px] border-2 border-line bg-side p-2 font-mono text-[12px] leading-relaxed outline-none focus:border-blue aria-[invalid]:border-red"
                  />
                </label>
              )}
            </div>
            <div className="min-w-0">
              <span className="mb-1.5 block text-xs font-semibold text-sub">
                Podgląd po układzie automatycznym
              </span>
              <div className="grid h-56 place-items-center overflow-hidden rounded-lg border border-line bg-bg p-2">
                {preview.data && !preview.isError ? (
                  // biome-ignore lint/performance/noImgElement: SVG z podglądu API, bez optymalizacji Next.js
                  <img
                    alt="Podgląd diagramu"
                    className={cx('max-h-full max-w-full', preview.isFetching && 'opacity-60')}
                    src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(preview.data.svg)}`}
                  />
                ) : preview.isFetching ? (
                  <Spinner />
                ) : (
                  <span className="px-4 text-center text-xs text-sub">
                    {preview.isError ? 'Popraw kod, żeby zobaczyć podgląd.' : 'Podgląd pojawi się tutaj.'}
                  </span>
                )}
              </div>
              <p className={cx('mt-1.5 text-xs', preview.isError ? 'text-red' : 'text-sub')}>
                {preview.isError
                  ? preview.error.message
                  : preview.data
                    ? `${preview.data.nodes} węzłów · ${preview.data.edges} połączeń${preview.data.warnings.length ? ` · ${preview.data.warnings.join(', ')}` : ''}`
                    : ' '}
              </p>
            </div>
          </div>
        ) : null}
        {create.error && !Object.keys(fieldErr).length ? (
          <div className="mt-3">
            <Alert>{create.error.message}</Alert>
          </div>
        ) : null}
      </form>
    </Modal>
  );
}
