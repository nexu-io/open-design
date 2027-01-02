"use client"
import * as React from "react"
import {
  AnimatePresence,
  Reorder,
  motion,
  useReducedMotion,
} from "framer-motion"
import {
  RiCloseLine as X,
  RiFileImageLine as FileImage,
  RiFileLine as FileIcon,
  RiFileTextLine as FileText,
  RiFileZipLine as FileArchive,
  RiRefreshLine as RotateCw,
  RiUploadCloud2Line as UploadCloud,
} from "open-design-ui/icons"
import { cn } from "./cn"

export interface FileDropPhysicsLabels {
  dropIdle: string
  dropActive: string
  chooseFilesAria: string
  upToFiles: (maxFiles: number) => string
  doneProgress: (done: number, total: number) => string
  uploaded: string
  uploading: string
  failed: string
  skipped: (count: number, maxSizeMb: number) => string
  maxFilesReached: (maxFiles: number) => string
  retryAria: (fileName: string) => string
  removeAria: (fileName: string) => string
}

export interface FileDropPhysicsProps {
  /** Do the upload. Call `progress(0..100)` as it goes. Reject to show the error state. */
  onUpload?: (file: File, progress: (percent: number) => void) => Promise<void>
  /** Optional custom extractor for dropped DataTransfer items (e.g. folders). */
  extractDroppedFiles?: (dataTransfer: DataTransfer) => Promise<File[]> | File[]
  /** Optional callback fired once all files from a drop/select batch succeed. */
  onBatchComplete?: (files: File[], source?: "drop" | "picker") => void
  /** Skip rendering an inline file list and hand selected/dropped files directly to `onBatchComplete`. */
  immediateHandoff?: boolean
  /** Optional callback fired when drag-over state changes. */
  onDragStateChange?: (over: boolean) => void
  title: string
  badge?: string
  hint: string
  /** Comma separated, same format as the input accept attribute. */
  accept?: string
  maxFiles?: number
  maxSizeMb?: number
  labels: FileDropPhysicsLabels
  footer?: React.ReactNode
  className?: string
}

type Status = "uploading" | "done" | "error"
interface Row {
  id: string
  file: File
  status: Status
  progress: number
  tilt: number
  dx: number
}

const BURST_COLOR = "var(--motion-creative-video)"
const BRAND_GREEN = "var(--motion-accent)"
const CARD_SHADOW = "var(--motion-shadow-lg)"
const ICON_SHADOW = "var(--motion-shadow-md)"
const ROW_SHADOW = "var(--motion-shadow-sm)"
const INK_PRIMARY = "var(--motion-strong)"
const INK_MUTED = "var(--motion-muted)"
const SURFACE_SUBTLE = "var(--motion-inset)"
const BORDER_SUBTLE = "var(--motion-border)"
const BORDER_DASHED = "var(--motion-border-strong)"

const formatSize = (n: number) =>
  n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`

const kindOf = (f: File) =>
  f.type.startsWith("image/")
    ? FileImage
    : f.type === "application/pdf" || f.type.startsWith("text/") || /\.(?:html?|css|js|ts|json|svg|md)$/i.test(f.name)
      ? FileText
      : /zip|rar|7z|tar/i.test(f.type + f.name)
        ? FileArchive
        : FileIcon

function Burst({ compact }: { compact?: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "pointer-events-none absolute z-10",
        compact ? "right-6 top-6" : "right-4 top-1/2",
      )}
    >
      {Array.from({ length: 14 }).map((_, i) => {
        const a = (i / 14) * Math.PI * 2
        const r = (compact ? 20 : 30) + ((i * 17) % (compact ? 18 : 26))
        return (
          <motion.span
            key={i}
            className="absolute -ml-1 -mt-1 size-2 rounded-full"
            style={{
              background: i % 2 ? "var(--motion-accent)" : BURST_COLOR,
              boxShadow: `0 0 10px ${BURST_COLOR}`,
            }}
            initial={{ x: 0, y: 0, opacity: 1, scale: 1 }}
            animate={{ x: Math.cos(a) * r, y: Math.sin(a) * r, opacity: 0, scale: 0.2 }}
            transition={{ duration: 0.8, ease: "easeOut" }}
          />
        )
      })}
    </span>
  )
}

const isTestDom = () =>
  typeof navigator !== "undefined" && /happydom|jsdom/i.test(navigator.userAgent)

function Ring({ value, status, compact }: { value: number; status: Status; compact?: boolean }) {
  const prefersReduced = useReducedMotion()
  const reduce = Boolean(prefersReduced) || isTestDom()
  const r = 14
  const c = 2 * Math.PI * r
  return (
    <span
      className={cn(
        "relative grid shrink-0 place-items-center",
        compact ? "size-6" : "size-11",
      )}
      aria-hidden="true"
    >
      <svg viewBox="0 0 36 36" className="absolute inset-0 -rotate-90" aria-hidden>
        <circle cx="18" cy="18" r={r} fill="none" strokeWidth="3" stroke={BORDER_SUBTLE} />
        <motion.circle
          cx="18"
          cy="18"
          r={r}
          fill="none"
          strokeWidth="3"
          strokeLinecap="round"
          stroke={status === "error" ? "var(--motion-danger)" : "var(--motion-accent)"}
          strokeDasharray={c}
          initial={false}
          animate={{ strokeDashoffset: c * (1 - (status === "done" ? 1 : value / 100)) }}
          transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 120, damping: 20 }}
        />
      </svg>
      {status === "done" ? (
        <svg
          viewBox="0 0 24 24"
          className={cn("relative text-accent", compact ? "size-3.5" : "size-5")}
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <motion.path
            d="M5 12.5l4.5 4.5L19 7.5"
            initial={{ pathLength: reduce ? 1 : 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: 0.4, delay: 0.1 }}
          />
        </svg>
      ) : status === "error" ? (
        <span className={cn("relative font-bold text-danger", compact ? "text-[11px]" : "text-sm")}>!</span>
      ) : (
        <span className={cn("relative font-semibold tabular-nums", compact ? "text-[9px]" : "text-[11px]")} style={{ color: INK_PRIMARY }}>{Math.round(value)}</span>
      )}
    </span>
  )
}

export function FileDropPhysics({
  onUpload,
  extractDroppedFiles,
  onBatchComplete,
  immediateHandoff = false,
  onDragStateChange,
  title,
  badge,
  hint,
  accept,
  maxFiles = 6,
  maxSizeMb = 25,
  labels,
  footer,
  className,
}: FileDropPhysicsProps) {
  const prefersReduced = useReducedMotion()
  const reduce = Boolean(prefersReduced) || isTestDom()
  const input = React.useRef<HTMLInputElement>(null)
  const [rows, setRows] = React.useState<Row[]>([])
  const [over, setOver] = React.useState(false)
  const [note, setNote] = React.useState("")
  const alive = React.useRef(true)
  const dragDepth = React.useRef(0)
  React.useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const updateOver = React.useCallback(
    (next: boolean) => {
      setOver(next)
      onDragStateChange?.(next)
    },
    [onDragStateChange],
  )

  const patch = React.useCallback(
    (id: string, p: Partial<Row>) => setRows((r) => r.map((x) => (x.id === id ? { ...x, ...p } : x))),
    [],
  )

  const start = React.useCallback(
    async (row: Row): Promise<boolean> => {
      if (!onUpload) {
        if (alive.current) patch(row.id, { status: "done", progress: 100 })
        return true
      }
      patch(row.id, { status: "uploading", progress: 0 })
      try {
        await onUpload(row.file, (n) => {
          if (alive.current) patch(row.id, { progress: Math.max(0, Math.min(100, n)) })
        })
        if (alive.current) patch(row.id, { status: "done", progress: 100 })
        return true
      } catch {
        if (alive.current) patch(row.id, { status: "error" })
        return false
      }
    },
    [onUpload, patch],
  )

  const add = React.useCallback(
    (list: FileList | File[] | null, source: "drop" | "picker") => {
      if (!list) return
      const files = Array.from(list)
      if (files.length === 0) return
      if (immediateHandoff) {
        setNote("")
        onBatchComplete?.(files, source)
        return
      }
      const okType = (f: File) =>
        !accept ||
        accept.split(",").some((a) => {
          const rule = a.trim().toLowerCase()
          return rule.startsWith(".")
            ? f.name.toLowerCase().endsWith(rule)
            : rule.endsWith("/*")
              ? f.type.toLowerCase().startsWith(rule.slice(0, -1))
              : f.type.toLowerCase() === rule
        })
      const good = files.filter((f) => f.size <= maxSizeMb * 1048576 && okType(f))
      const room = Math.max(0, maxFiles - rows.length)
      const take = good.slice(0, room)
      const msgs = [
        files.length - good.length
          ? labels.skipped(files.length - good.length, maxSizeMb)
          : "",
        good.length > take.length
          ? labels.maxFilesReached(maxFiles)
          : "",
      ].filter(Boolean)
      setNote(msgs.join(", "))
      if (take.length === 0) return

      const made = take.map(
        (file, i): Row => ({
          id: `${file.name}-${file.size}-${Math.random().toString(36).slice(2, 7)}`,
          file,
          status: "uploading",
          progress: 0,
          tilt: (Math.random() - 0.5) * 3,
          dx: (Math.random() - 0.5) * 12 + (i % 2 ? 4 : -4),
        }),
      )
      setRows((r) => [...r, ...made])

      const batchPromises = made.map(
        (m, i) =>
          new Promise<File | null>((resolve) => {
            setTimeout(() => {
              void start(m).then((ok) => resolve(ok ? m.file : null))
            }, 320 + i * 140)
          }),
      )

      if (onBatchComplete) {
        void Promise.all(batchPromises).then((completed) => {
          if (!alive.current) return
          const succeeded = completed.filter((f): f is File => f !== null)
          if (succeeded.length > 0) onBatchComplete(succeeded, source)
        })
      }
    },
    [accept, immediateHandoff, labels, maxFiles, maxSizeMb, onBatchComplete, rows.length, start],
  )

  const isCompactDrop = rows.length > 0
  const isMultiRow = rows.length > 1
  const isScrollableRail = rows.length > 3
  const railRef = React.useRef<HTMLUListElement>(null)
  const doneCount = rows.filter((r) => r.status === "done").length
  const total = rows.length
    ? rows.reduce((a, r) => a + (r.status === "done" ? 100 : r.progress), 0) / rows.length
    : 0
  const spring = reduce
    ? { duration: 0.01 }
    : { type: "spring" as const, stiffness: 190, damping: 16, mass: 0.95 }

  const handleRailWheel = React.useCallback((e: React.WheelEvent<HTMLUListElement>) => {
    const rail = railRef.current
    if (!rail || rail.scrollWidth <= rail.clientWidth) return
    if (!e.ctrlKey && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      rail.scrollLeft += e.deltaY
      e.preventDefault()
    }
  }, [])

  return (
    <div
      className={cn(
        "relative w-full max-w-[488px]",
        className,
      )}
    >
      <section
        aria-label={title}
        onDragEnter={(e) => {
          e.preventDefault()
          dragDepth.current += 1
          updateOver(true)
        }}
        onDragOver={(e) => {
          e.preventDefault()
          if (!over) updateOver(true)
        }}
        onDragLeave={() => {
          dragDepth.current = Math.max(0, dragDepth.current - 1)
          if (dragDepth.current === 0) updateOver(false)
        }}
        onDrop={(e) => {
          e.preventDefault()
          e.stopPropagation()
          dragDepth.current = 0
          updateOver(false)
          if (extractDroppedFiles) {
            void Promise.resolve(extractDroppedFiles(e.dataTransfer)).then((extracted) => {
              add(extracted, "drop")
            })
          } else {
            add(e.dataTransfer.files, "drop")
          }
        }}
        style={{
          color: INK_PRIMARY,
          boxShadow: `inset 0 0 0 1px ${BORDER_SUBTLE}, ${CARD_SHADOW}`,
        }}
        className="relative rounded-2xl bg-surface px-4 py-3"
      >
        <header className="relative flex items-baseline justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="m-0 truncate text-sm font-normal tracking-tight" style={{ color: INK_PRIMARY }}>
              {title}
            </h2>
            {badge && <span className="om-html-free-badge">{badge}</span>}
          </div>
          <p aria-live="polite" className="m-0 shrink-0 text-xs tabular-nums" style={{ color: INK_MUTED }}>
            {rows.length ? labels.doneProgress(doneCount, rows.length) : labels.upToFiles(maxFiles)}
          </p>
        </header>

        {/* drop target: full card when empty, slim horizontal strip once files are added */}
        <motion.button
          type="button"
          layout={reduce ? undefined : "size"}
          onClick={() => input.current?.click()}
          aria-label={labels.chooseFilesAria}
          data-compact={isCompactDrop || undefined}
          animate={reduce ? undefined : { borderRadius: over ? 24 : isCompactDrop ? 14 : 16 }}
          transition={reduce ? undefined : { duration: 0.22, ease: "easeOut" }}
          className={cn(
            "relative mt-2.5 w-full overflow-hidden border-2 border-dashed outline-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
            isCompactDrop
              ? "flex min-h-0 items-center justify-start rounded-[14px] px-3.5 py-2 text-left"
              : "grid min-h-[100px] place-items-center rounded-[16px] px-4 py-3.5 text-center",
            over ? "border-accent bg-accent/10" : "hover:border-accent/60",
          )}
          style={{
            borderRadius: reduce ? (isCompactDrop ? 14 : 16) : undefined,
            backgroundColor: over ? undefined : SURFACE_SUBTLE,
            borderColor: over ? undefined : BORDER_DASHED,
          }}
        >
          {!reduce && !isCompactDrop &&
            [0, 1, 2].map((i) => (
              <motion.span
                key={i}
                aria-hidden
                className="pointer-events-none absolute left-1/2 top-1/2 size-20 -translate-x-1/2 -translate-y-1/2 rounded-full border border-accent/40"
                animate={{
                  scale: over ? [0.6, 2.4] : [0.5, 1.7],
                  opacity: over ? [0.7, 0] : [0.25, 0],
                }}
                transition={{
                  duration: over ? 1.1 : 3,
                  repeat: Infinity,
                  delay: i * (over ? 0.35 : 1),
                  ease: "easeOut",
                }}
              />
            ))}
          <span
            className={cn(
              "relative flex min-w-0",
              isCompactDrop ? "w-full flex-row items-center gap-3 text-left" : "flex-col items-center gap-1.5",
            )}
          >
            <motion.span
              animate={
                reduce || isCompactDrop
                  ? undefined
                  : { y: over ? [0, -6, 0] : [0, -3, 0] }
              }
              transition={{ duration: over ? 0.7 : 2.4, repeat: Infinity, ease: "easeInOut" }}
              className={cn(
                "grid shrink-0 place-items-center",
                isCompactDrop ? "size-8 rounded-lg" : "size-10 rounded-xl",
              )}
              style={{ background: BRAND_GREEN, color: "var(--motion-on-action)", boxShadow: ICON_SHADOW }}
            >
              <UploadCloud className={isCompactDrop ? "size-4" : "size-5"} aria-hidden />
            </motion.span>
            <span className={cn("grid min-w-0 gap-0.5", isCompactDrop ? "flex-1" : "justify-items-center")}>
              <span className="text-step-13 font-medium" style={{ color: INK_PRIMARY }}>
                {over ? labels.dropActive : labels.dropIdle}
              </span>
              <span className="text-xs" style={{ color: INK_MUTED }}>{hint}</span>
            </span>
          </span>
        </motion.button>
        <input
          ref={input}
          type="file"
          multiple
          accept={accept}
          hidden
          onChange={(e) => {
            add(e.target.files, "picker")
            e.target.value = ""
          }}
        />
        {note && (
          <p aria-live="polite" className="relative m-0 mt-2 min-h-4 text-left text-xs text-danger">
            {note}
          </p>
        )}

        {rows.length > 1 && (
          <div
            className="relative mt-2.5 h-1.5 overflow-hidden rounded-full"
            style={{ backgroundColor: SURFACE_SUBTLE }}
            role="progressbar"
            aria-label={labels.doneProgress(doneCount, rows.length)}
            aria-valuenow={Math.round(total)}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <motion.div
              className="h-full rounded-full"
              style={{ background: BRAND_GREEN }}
              animate={{ width: `${total}%` }}
              transition={{ type: "spring", stiffness: 120, damping: 20 }}
            />
          </div>
        )}

        {/* files fall into a single horizontal rail (3.5 visible cards when >= 4 files, horizontally scrollable) */}
        {rows.length > 0 && (
          <Reorder.Group
            ref={railRef}
            axis="x"
            values={rows}
            onReorder={setRows}
            onWheel={handleRailWheel}
            data-layout={isMultiRow ? "horizontal" : "single"}
            data-scrollable={isScrollableRail || undefined}
            className={cn(
              "om-html-drop-rail relative mt-3 flex flex-nowrap items-stretch gap-2 p-0 py-1",
              isScrollableRail ? "overflow-x-auto overflow-y-hidden" : "overflow-visible",
            )}
          >
            <AnimatePresence initial={false}>
              {rows.map((r, i) => {
                const Icon = kindOf(r.file)
                return (
                  <Reorder.Item
                    key={r.id}
                    value={r}
                    layout="position"
                    initial={{
                      opacity: 0,
                      y: reduce ? 0 : -48,
                      rotate: reduce ? 0 : r.tilt * -3,
                      scale: reduce ? 1 : 0.92,
                    }}
                    animate={{
                      opacity: 1,
                      y: 0,
                      x: 0,
                      rotate: reduce ? 0 : (isMultiRow ? r.tilt * 0.25 : r.tilt * 0.45),
                      scale: 1,
                    }}
                    exit={{
                      opacity: 0,
                      y: reduce ? 0 : -24,
                      scale: 0.86,
                      transition: { duration: 0.2 },
                    }}
                    transition={{ ...spring, delay: reduce ? 0 : Math.min(i, 5) * 0.04 }}
                    whileHover={reduce ? undefined : { rotate: 0, y: -2, zIndex: 5 }}
                    whileDrag={
                      reduce
                        ? undefined
                        : { scale: 1.04, rotate: 0, zIndex: 20, boxShadow: CARD_SHADOW }
                    }
                    className={cn(
                      "relative flex cursor-grab list-none rounded-xl border bg-surface active:cursor-grabbing",
                      isMultiRow
                        ? cn(
                            "flex-col justify-between gap-2 p-2.5",
                            isScrollableRail
                              ? "shrink-0"
                              : "min-w-0 flex-1 basis-0",
                          )
                        : "min-w-0 flex-1 flex-row items-center gap-3 p-3",
                      r.status === "error"
                        ? "border-danger/60"
                        : r.status === "done"
                          ? "border-accent/50"
                          : "",
                    )}
                    style={{
                      boxShadow: ROW_SHADOW,
                      borderColor: r.status === "uploading" ? BORDER_SUBTLE : undefined,
                      ...(isMultiRow && isScrollableRail
                        ? { width: "calc((100% - 24px) / 3.5)", minWidth: 108 }
                        : undefined),
                    }}
                  >
                    {r.status === "done" && !reduce && <Burst compact={isMultiRow} />}
                    {isMultiRow ? (
                      <>
                        <div className="flex items-center justify-between gap-1">
                          <span
                            className="grid size-7 shrink-0 place-items-center rounded-md text-accent"
                            style={{ backgroundColor: SURFACE_SUBTLE }}
                          >
                            <Icon className="size-3.5" aria-hidden />
                          </span>
                          <div className="flex items-center gap-0.5">
                            <Ring value={r.progress} status={r.status} compact />
                            {r.status === "error" && (
                              <motion.button
                                type="button"
                                onClick={() => {
                                  void start(r).then((ok) => {
                                    if (ok && onBatchComplete) onBatchComplete([r.file])
                                  })
                                }}
                                aria-label={labels.retryAria(r.file.name)}
                                initial={{ scale: 0 }}
                                animate={{ scale: 1, rotate: [0, -20, 0] }}
                                className="grid size-6 place-items-center rounded-md text-accent outline-none focus-visible:outline-2 focus-visible:outline-ring"
                              >
                                <RotateCw className="size-3" aria-hidden />
                              </motion.button>
                            )}
                            <motion.button
                              type="button"
                              onClick={() => setRows((x) => x.filter((y) => y.id !== r.id))}
                              aria-label={labels.removeAria(r.file.name)}
                              className="grid size-6 shrink-0 place-items-center rounded-md outline-none focus-visible:outline-2 focus-visible:outline-ring"
                              style={{ color: INK_MUTED }}
                            >
                              <X className="size-3" aria-hidden />
                            </motion.button>
                          </div>
                        </div>
                        <span className="min-w-0 text-left">
                          <span
                            className="block truncate text-[11px] font-semibold leading-tight"
                            style={{ color: INK_PRIMARY }}
                            title={r.file.name}
                          >
                            {r.file.name}
                          </span>
                          <span className="mt-0.5 block truncate text-[10px] leading-tight" style={{ color: INK_MUTED }}>
                            {r.status === "error"
                              ? labels.failed
                              : r.status === "done"
                                ? `${formatSize(r.file.size)} · ${labels.uploaded}`
                                : `${formatSize(r.file.size)} · ${labels.uploading}`}
                          </span>
                        </span>
                      </>
                    ) : (
                      <>
                        <span
                          className="grid size-10 shrink-0 place-items-center rounded-lg text-accent"
                          style={{ backgroundColor: SURFACE_SUBTLE }}
                        >
                          <Icon className="size-5" aria-hidden />
                        </span>
                        <span className="min-w-0 flex-1 text-left">
                          <span
                            className="block truncate text-sm font-medium"
                            style={{ color: INK_PRIMARY }}
                            title={r.file.name}
                          >
                            {r.file.name}
                          </span>
                          <span className="block truncate text-xs" style={{ color: INK_MUTED }}>
                            {r.status === "error"
                              ? labels.failed
                              : r.status === "done"
                                ? `${formatSize(r.file.size)} · ${labels.uploaded}`
                                : `${formatSize(r.file.size)} · ${labels.uploading}`}
                          </span>
                        </span>
                        <Ring value={r.progress} status={r.status} />
                        {r.status === "error" && (
                          <motion.button
                            type="button"
                            onClick={() => {
                              void start(r).then((ok) => {
                                if (ok && onBatchComplete) onBatchComplete([r.file])
                              })
                            }}
                            aria-label={labels.retryAria(r.file.name)}
                            initial={{ scale: 0 }}
                            animate={{ scale: 1, rotate: [0, -20, 0] }}
                            className="grid size-9 place-items-center rounded-lg text-accent outline-none focus-visible:outline-2 focus-visible:outline-ring"
                          >
                            <RotateCw className="size-4" aria-hidden />
                          </motion.button>
                        )}
                        <motion.button
                          type="button"
                          onClick={() => setRows((x) => x.filter((y) => y.id !== r.id))}
                          aria-label={labels.removeAria(r.file.name)}
                          className="grid size-9 shrink-0 place-items-center rounded-lg outline-none focus-visible:outline-2 focus-visible:outline-ring"
                          style={{ color: INK_MUTED }}
                        >
                          <X className="size-4" aria-hidden />
                        </motion.button>
                      </>
                    )}
                  </Reorder.Item>
                )
              })}
            </AnimatePresence>
          </Reorder.Group>
        )}

        {footer && <div className="relative mt-2.5">{footer}</div>}
      </section>
    </div>
  )
}

export default FileDropPhysics
