"use client";

import { useEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from "react";

/** Small, dependency-free UI primitives shared by every screen. */

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

// ---- Button ----------------------------------------------------------------

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: "bg-brand-600 text-white hover:bg-brand-700 disabled:bg-brand-300",
  secondary:
    "border border-ink-300 bg-surface text-ink-800 hover:bg-ink-50 disabled:text-ink-400 disabled:bg-ink-50",
  ghost: "text-ink-700 hover:bg-ink-100 disabled:text-ink-400",
  danger: "bg-rose-600 text-white hover:bg-rose-700 disabled:bg-rose-300",
};

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: "md" | "lg";
  /** Shows a spinner and blocks clicks: the guard against double submits. */
  loading?: boolean;
}

export function Button({
  variant = "secondary",
  size = "md",
  loading = false,
  disabled,
  className,
  children,
  type = "button",
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cx(
        "inline-flex items-center justify-center gap-2 rounded-md font-medium transition-colors",
        "disabled:cursor-not-allowed",
        size === "lg" ? "min-h-12 px-5 text-base" : "min-h-10 px-4 text-sm",
        BUTTON_VARIANTS[variant],
        className,
      )}
      {...rest}
    >
      {loading && <Spinner className="h-4 w-4" />}
      {children}
    </button>
  );
}

// ---- Feedback --------------------------------------------------------------

export function Spinner({ className, label }: { className?: string; label?: string }) {
  return (
    <span role={label ? "status" : undefined} className="inline-flex items-center">
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill="none"
        className={cx("animate-spin", className ?? "h-5 w-5")}
      >
        <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
        <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
      </svg>
      {label && <span className="sr-only">{label}</span>}
    </span>
  );
}

type Tone = "info" | "success" | "warning" | "error";

const ALERT_TONES: Record<Tone, string> = {
  info: "border-brand-200 bg-brand-50 text-brand-800",
  success: "border-emerald-200 bg-emerald-50 text-emerald-900",
  warning: "border-amber-200 bg-amber-50 text-amber-900",
  error: "border-rose-200 bg-rose-50 text-rose-900",
};

export function Alert({
  tone = "info",
  title,
  children,
  actions,
  className,
}: {
  tone?: Tone;
  title?: string;
  children?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div
      // Errors interrupt a screen reader; the rest are announced politely.
      role={tone === "error" ? "alert" : "status"}
      className={cx("rounded-md border px-4 py-3 text-sm", ALERT_TONES[tone], className)}
    >
      {title && <p className="font-semibold">{title}</p>}
      {children && <div className={cx(title && "mt-1", "space-y-1")}>{children}</div>}
      {actions && <div className="mt-3 flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <section className={cx("rounded-lg border border-ink-200 bg-surface p-5 sm:p-6", className)}>
      {children}
    </section>
  );
}

const BADGE_TONES = {
  neutral: "bg-ink-100 text-ink-700",
  brand: "bg-brand-50 text-brand-700",
  green: "bg-emerald-50 text-emerald-700",
  amber: "bg-amber-50 text-amber-800",
  red: "bg-rose-50 text-rose-700",
} as const;

export function Badge({
  tone = "neutral",
  children,
}: {
  tone?: keyof typeof BADGE_TONES;
  children: ReactNode;
}) {
  return (
    <span
      className={cx(
        "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium",
        BADGE_TONES[tone],
      )}
    >
      {children}
    </span>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cx("animate-pulse rounded-md bg-ink-200", className)} />;
}

/** Full-area loading / error / empty state. */
export function StateMessage({
  title,
  description,
  action,
  busy = false,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  busy?: boolean;
}) {
  return (
    <div
      role={busy ? "status" : undefined}
      className="mx-auto flex max-w-md flex-col items-center py-14 text-center"
    >
      {busy && <Spinner className="mb-4 h-8 w-8 text-brand-600" />}
      <h2 className="text-lg font-semibold">{title}</h2>
      {description && <p className="mt-1 text-sm text-ink-600">{description}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

// ---- Confirm dialog --------------------------------------------------------

/** Native <dialog>: focus trap, Escape to close and backdrop come for free. */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = "Cancel",
  destructive = false,
  busy = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  destructive?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onCancel();
      }}
      aria-labelledby="confirm-title"
      className="m-auto w-[min(92vw,26rem)] rounded-lg p-0 shadow-xl backdrop:bg-ink-900/50"
    >
      <div className="p-6">
        <h2 id="confirm-title" className="text-lg font-semibold">
          {title}
        </h2>
        <div className="mt-2 text-sm text-ink-600">{description}</div>
        <div className="mt-6 flex justify-end gap-2">
          <Button onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </Button>
          <Button variant={destructive ? "danger" : "primary"} loading={busy} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </dialog>
  );
}

// ---- Score visuals ---------------------------------------------------------

const SCORE_TONE = {
  good: { stroke: "stroke-emerald-500", text: "text-emerald-700", bar: "bg-emerald-500" },
  ok: { stroke: "stroke-amber-500", text: "text-amber-700", bar: "bg-amber-500" },
  weak: { stroke: "stroke-rose-500", text: "text-rose-700", bar: "bg-rose-500" },
} as const;

export function toneForPercent(percent: number): keyof typeof SCORE_TONE {
  return percent >= 75 ? "good" : percent >= 50 ? "ok" : "weak";
}

export function ScoreRing({ score, size = 132 }: { score: number | null; size?: number }) {
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  const tone = score === null ? null : SCORE_TONE[toneForPercent(score)];
  const label = score === null ? "No score" : `Overall score ${Math.round(score)} out of 100`;

  return (
    <div role="img" aria-label={label} className="relative shrink-0" style={{ width: size, height: size }}>
      <svg viewBox="0 0 120 120" className="h-full w-full -rotate-90">
        <circle cx="60" cy="60" r={radius} fill="none" strokeWidth="10" className="stroke-ink-200" />
        {score !== null && (
          <circle
            cx="60"
            cy="60"
            r={radius}
            fill="none"
            strokeWidth="10"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={circumference * (1 - score / 100)}
            className={tone!.stroke}
          />
        )}
      </svg>
      <div aria-hidden="true" className="absolute inset-0 grid place-items-center">
        <div className="text-center">
          <div className={cx("text-3xl font-bold tabular-nums", tone ? tone.text : "text-ink-400")}>
            {score === null ? "—" : Math.round(score)}
          </div>
          <div className="text-xs text-ink-500">{score === null ? "not scored" : "out of 100"}</div>
        </div>
      </div>
    </div>
  );
}

/** Labelled horizontal bar for a 0-`max` value. */
export function Meter({ label, value, max = 10, hint }: { label: string; value: number; max?: number; hint?: string }) {
  const percent = Math.max(0, Math.min(100, (value / max) * 100));
  const tone = SCORE_TONE[toneForPercent(percent)];
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="font-medium text-ink-800">{label}</span>
        <span className="tabular-nums text-ink-600">
          {value}
          <span className="text-ink-400">/{max}</span>
        </span>
      </div>
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={value}
        className="mt-1.5 h-2 overflow-hidden rounded-full bg-ink-200"
      >
        <div className={cx("h-full rounded-full", tone.bar)} style={{ width: `${percent}%` }} />
      </div>
      {hint && <p className="mt-1 text-xs text-ink-500">{hint}</p>}
    </div>
  );
}
