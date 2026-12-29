"use client";
import { Plus, Trash2, X } from "lucide-react";
import { clsx } from "clsx";
import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import { useFieldArray, useForm, useWatch, type Control, type UseFormRegister } from "react-hook-form";
import { translateError } from "@/lib/i18n";
import { post, type ApiError } from "@/lib/post";
import { useLocale, useT } from "./i18n";

export interface Option { value: string; label: string }
export interface Field {
  name: string;
  label: string;
  type?: "text" | "date" | "time" | "email" | "number" | "decimal" | "select" | "textarea" | "checkbox" | "multi" | "lines";
  options?: Option[];
  required?: boolean;
  hint?: string;
  wide?: boolean;
  fields?: Field[];
  /** Lines come from the document and cannot be added or removed. */
  fixed?: boolean;
  showIf?: { name: string; in: string[] };
}
export interface CommandFormProps {
  command: string;
  endpoint?: string;
  fields: Field[];
  values?: Record<string, unknown>;
  hidden?: Record<string, unknown>;
  /** Wraps the visible values under this key, for commands with nested content. */
  nest?: string;
  submit: string;
  goTo?: string;
  onDone?: () => void;
}
type Values = Record<string, any>;

const blankLine = (fields: Field[]) => Object.fromEntries(fields.map((f) => [f.name, ""]));

export function CommandForm({ command, endpoint, fields, values, hidden, nest, submit, goTo, onDone }: CommandFormProps) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const key = useRef<string>(undefined);
  const [error, setError] = useState<ApiError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const defaults: Values = Object.fromEntries(fields.map((f) => [f.name, values?.[f.name] ?? (f.type === "lines" ? [blankLine(f.fields!)] : f.type === "checkbox" ? false : f.type === "multi" ? [] : "")]));
  const { register, control, handleSubmit, reset, formState } = useForm<Values>({ defaultValues: defaults });

  const send = handleSubmit(async (v) => {
    setError(null);
    key.current ??= crypto.randomUUID();
    const visible = Object.fromEntries(fields.filter((f) => !f.showIf || f.showIf.in.includes(v[f.showIf.name])).map((f) => [f.name, f.type === "lines" ? (v[f.name] as Values[]).filter((l) => !f.fixed || l.qty !== "") : v[f.name]]));
    const r = await post(endpoint ?? `/api/commands/${command}`, nest ? { ...hidden, [nest]: visible } : { ...visible, ...hidden }, key.current);
    if (!r.ok) {
      if (r.error.code !== "NETWORK" && r.error.code !== "INTERNAL") key.current = undefined;
      return setError(r.error);
    }
    key.current = undefined;
    if (r.data.notice) return setNotice(r.data.notice);
    reset(values ? v : defaults); // A form that edits a record keeps what was just saved.
    onDone?.();
    if (goTo) router.push(goTo.replace(":id", r.data.salesOrderId ?? r.data.id));
    router.refresh();
  });
  const err = (path: string) => error?.fields?.[nest ? `${nest}.${path}` : path];

  if (notice) return <div className="grid gap-3"><p>{t("Account ready. Send this one-time link to the person so they can set a password:")}</p><textarea readOnly className="field" rows={4} dir="ltr" value={notice} /><button className="btn" onClick={() => { setNotice(null); onDone?.(); router.refresh(); }}>{t("Close")}</button></div>;
  return (
    <form onSubmit={send} noValidate className="grid gap-4">
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
        {fields.map((f) => <Visible key={f.name} f={f} control={control}>
          {f.type === "lines" ? <Lines f={f} control={control} register={register} err={err} /> : <Input f={f} name={f.name} register={register} error={err(f.name)} />}
        </Visible>)}
      </div>
      {error && <p role="alert" className="rounded-md border border-bad px-3 py-2 text-bad">{translateError(locale, error)}</p>}
      <div><button className="btn btn-primary" disabled={formState.isSubmitting}>{formState.isSubmitting ? t("Saving…") : submit}</button></div>
    </form>
  );
}

function Visible({ f, control, children }: { f: Field; control: Control<Values>; children: React.ReactNode }) {
  const v = useWatch({ control, name: f.showIf?.name ?? f.name });
  if (f.showIf && !f.showIf.in.includes(v)) return null;
  return <div className={clsx("min-w-0", (f.type === "lines" || f.type === "textarea" || f.type === "multi" || f.wide) && "sm:col-span-2")}>{children}</div>;
}

function Input({ f, name, register, error, bare }: { f: Field; name: string; register: UseFormRegister<Values>; error?: string; bare?: boolean }) {
  const id = useId();
  const t = useT();
  const common = { id, ...register(name), "aria-invalid": error ? true : undefined, "aria-describedby": error || f.hint ? `${id}-d` : undefined, "aria-label": bare ? f.label : undefined };
  const control =
    f.type === "select" ? <select {...common} className="field"><option value="">{t("Choose…")}</option>{f.options!.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
    : f.type === "textarea" ? <textarea {...common} rows={2} className="field" />
    : f.type === "multi" ? <fieldset className="grid max-h-48 grid-cols-2 gap-1 overflow-y-auto rounded-md border border-line p-2">{f.options!.map((o) => <label key={o.value} className="flex items-center gap-2"><input type="checkbox" value={o.value} {...register(name)} />{o.label}</label>)}</fieldset>
    : f.type === "checkbox" ? <input {...common} type="checkbox" className="size-4" />
    : <input {...common} type={f.type === "decimal" ? "text" : (f.type ?? "text")} inputMode={f.type === "decimal" ? "decimal" : undefined} dir={f.type === "decimal" || f.type === "email" ? "ltr" : undefined} autoComplete="off" className={clsx("field", f.type === "decimal" && "num text-end")} />;
  return (
    <div className={f.type === "checkbox" ? "flex flex-row-reverse items-center justify-end gap-2" : "grid gap-1"}>
      {!bare && <label htmlFor={id} className="font-medium">{f.label}{f.required && <span className="text-bad"> *</span>}</label>}
      {control}
      {(error || (f.hint && !bare)) && <p id={`${id}-d`} className={error ? "text-bad" : "text-muted"}>{error ? t(error) : f.hint}</p>}
    </div>
  );
}

function Lines({ f, control, register, err }: { f: Field; control: Control<Values>; register: UseFormRegister<Values>; err: (p: string) => string | undefined }) {
  const t = useT();
  const { fields: rows, append, remove } = useFieldArray({ control, name: f.name });
  const cols = f.fields!;
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1 font-medium">{f.label}</legend>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[540px]">
          <thead><tr>{cols.filter((c) => c.name !== "lineIndex").map((c) => <th key={c.name} scope="col" className="px-1 pb-1 text-start font-normal text-muted">{c.label}</th>)}{!f.fixed && <th />}</tr></thead>
          <tbody>{rows.map((r, i) => (
            <tr key={r.id} className="align-top">
              {cols.filter((c) => c.name !== "lineIndex").map((c) => (
                <td key={c.name} className={clsx("p-1", c.type === "decimal" && "w-32")}>
                  {c.type === undefined && f.fixed ? <span className="inline-block py-1.5">{(r as Values)[c.name]}</span> : <Input bare f={c} name={`${f.name}.${i}.${c.name}`} register={register} error={err(`${f.name}.${i}.${c.name}`)} />}
                </td>
              ))}
              {!f.fixed && <td className="p-1"><button type="button" className="btn px-2" aria-label={t("Remove line")} onClick={() => remove(i)} disabled={rows.length === 1}><Trash2 size={15} /></button></td>}
            </tr>
          ))}</tbody>
        </table>
      </div>
      {err(f.name) && <p className="text-bad">{t(err(f.name)!)}</p>}
      {!f.fixed && <button type="button" className="btn mt-1" onClick={() => append(blankLine(cols))}><Plus size={15} />{t("Add line")}</button>}
    </fieldset>
  );
}

export function CommandDialog({ label, title, primary, danger, note, ...form }: CommandFormProps & { label: string; title?: string; primary?: boolean; danger?: boolean; note?: string }) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const wide = form.fields.some((f) => f.type === "lines");
  return (
    <>
      <button type="button" className={clsx("btn", primary && "btn-primary", danger && "btn-danger")} onClick={() => { setOpen(true); ref.current?.showModal(); }}>{label}</button>
      <dialog ref={ref} onClose={() => setOpen(false)} className={clsx("max-h-[92dvh] w-[calc(100%-2rem)] rounded-lg border border-line bg-surface p-5 text-start text-ink backdrop:bg-black/50", wide ? "max-w-4xl" : "max-w-xl")}>
        <div className="mb-4 flex items-start justify-between gap-4"><h2 className="text-lg">{title ?? label}</h2><button type="button" className="btn px-2" aria-label={t("Close")} onClick={() => ref.current?.close()}><X size={16} /></button></div>
        {note && <p className="mb-4 text-muted">{note}</p>}
        {open && <CommandForm {...form} onDone={() => ref.current?.close()} />}
      </dialog>
    </>
  );
}
