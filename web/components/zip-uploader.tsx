"use client";

import { useRef, useState } from "react";
import { unzipSync } from "fflate";

type Item = { name: string; size: number; status: string; scheduledAt?: string };
const VIDEO_EXTENSIONS = new Set([".mp4", ".mov", ".m4v", ".webm", ".mpeg", ".mpg", ".avi", ".wmv", ".3gp", ".mkv"]);

function isVideo(name: string) {
  const lower = name.toLowerCase();
  const dot = lower.lastIndexOf(".");
  return dot >= 0 && VIDEO_EXTENSIONS.has(lower.slice(dot));
}
function formatSize(bytes: number) {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} КБ`;
  return `${(bytes / 1024 / 1024).toFixed(1)} МБ`;
}
function toLocalInputValue(date: Date) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}
function moveOutOfQuietHours(date: Date, enabled: boolean, start: string, end: string) {
  if (!enabled) return date;
  const [sh, sm] = start.split(":").map(Number);
  const [eh, em] = end.split(":").map(Number);
  const startMinute = sh * 60 + sm;
  const endMinute = eh * 60 + em;
  const minute = date.getHours() * 60 + date.getMinutes();
  const quiet = startMinute < endMinute
    ? minute >= startMinute && minute < endMinute
    : minute >= startMinute || minute < endMinute;
  if (!quiet) return date;
  if (startMinute > endMinute && minute >= startMinute) date.setDate(date.getDate() + 1);
  date.setHours(eh, em, 0, 0);
  return date;
}
function buildSchedule(count: number, firstAt: Date, intervalMinutes: number, quietEnabled: boolean, quietStart: string, quietEnd: string) {
  const result: Date[] = [];
  let next = new Date(firstAt);
  for (let i = 0; i < count; i++) {
    next = moveOutOfQuietHours(new Date(next), quietEnabled, quietStart, quietEnd);
    result.push(new Date(next));
    next = new Date(next.getTime() + intervalMinutes * 60000);
  }
  return result;
}

export default function ZipUploader() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [progress, setProgress] = useState(0);
  const [startAt, setStartAt] = useState(() => toLocalInputValue(new Date(Date.now() + 5 * 60000)));
  const [intervalMinutes, setIntervalMinutes] = useState("60");
  const [quietEnabled, setQuietEnabled] = useState(true);
  const [quietStart, setQuietStart] = useState("23:00");
  const [quietEnd, setQuietEnd] = useState("08:00");
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "местное время";

  async function handleFile(file?: File) {
    if (!file) return;
    setMessage("");
    setItems([]);
    setProgress(0);
    if (!file.name.toLowerCase().endsWith(".zip")) {
      setMessage("Выбери ZIP-архив.");
      return;
    }
    if (file.size > 2 * 1024 * 1024 * 1024) {
      setMessage("Архив больше 2 ГБ. Раздели его на несколько ZIP-файлов.");
      return;
    }
    const firstAt = new Date(startAt);
    const interval = Number(intervalMinutes);
    if (!Number.isFinite(firstAt.getTime()) || firstAt.getTime() < Date.now() - 60000) {
      setMessage("Укажи время начала не раньше текущего времени.");
      return;
    }
    if (!Number.isInteger(interval) || interval < 1 || interval > 10080) {
      setMessage("Интервал должен быть от 1 минуты до 7 дней.");
      return;
    }
    if (quietEnabled && quietStart === quietEnd) {
      setMessage("Время начала и окончания тихого периода не должны совпадать.");
      return;
    }
    setBusy(true);
    let projectId: string | null = null;
    try {
      const projectResponse = await fetch("/api/projects", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ archiveName: file.name })
      });
      const projectData = await projectResponse.json();
      if (!projectResponse.ok) throw new Error(projectData.error || "Не удалось создать проект.");
      projectId = projectData.projectId as string;
      const archive = unzipSync(new Uint8Array(await file.arrayBuffer()));
      const videos = Object.entries(archive).filter(([name, data]) =>
        !name.endsWith("/") && !name.startsWith("__MACOSX/") && !name.split("/").some(part => part.startsWith(".")) &&
        isVideo(name) && data.length > 0
      );
      if (!videos.length) throw new Error("В архиве не найдено видео. Поддерживаются MP4, MOV, M4V, WEBM, MPEG, AVI, WMV, 3GP и MKV.");
      const totalBytes = videos.reduce((sum, [, data]) => sum + data.length, 0);
      if (totalBytes > 5 * 1024 * 1024 * 1024) throw new Error("Суммарный размер распакованных видео больше 5 ГБ.");
      await fetch("/api/projects", {
        method: "PATCH", headers: { "content-type": "application/json" },
        body: JSON.stringify({ projectId, stage: "uploading", totalVideos: videos.length })
      });
      const schedule = buildSchedule(videos.length, firstAt, interval, quietEnabled, quietStart, quietEnd);
      setItems(videos.map(([name, data], index) => ({
        name: name.split("/").pop() || name,
        size: data.length,
        status: "Ожидает",
        scheduledAt: schedule[index].toISOString()
      })));
      for (let i = 0; i < videos.length; i++) {
        const [path, data] = videos[i];
        const filename = path.split("/").pop() || path;
        setItems(current => current.map((item, index) => index === i ? { ...item, status: "Загрузка в хранилище…" } : item));
        const presign = await fetch("/api/uploads/presign", {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ filename, contentType: "application/octet-stream", size: data.length })
        });
        const signed = await presign.json();
        if (!presign.ok) throw new Error(signed.error || "Не удалось подготовить загрузку.");
        const put = await fetch(signed.uploadUrl, { method: "PUT", headers: { "content-type": "application/octet-stream" }, body: new Blob([data as BlobPart], { type: "application/octet-stream" }) });
        if (!put.ok) throw new Error(`Ошибка передачи файла ${filename} в хранилище (${put.status}).`);
        const complete = await fetch("/api/uploads/complete", {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ key: signed.key, filename, scheduledAt: schedule[i].toISOString(), projectId })
        });
        const result = await complete.json();
        if (!complete.ok) throw new Error(result.error || `Не удалось добавить ${filename} в очередь.`);
        setItems(current => current.map((item, index) => index === i ? { ...item, status: "Добавлено в очередь" } : item));
        setProgress(Math.round(((i + 1) / videos.length) * 100));
      }
      setMessage(`Готово: ${videos.length} видео добавлено в очередь по расписанию.`);
    } catch (error) {
      if (projectId) {
        await fetch("/api/projects", {
          method: "PATCH", headers: { "content-type": "application/json" },
          body: JSON.stringify({ projectId, stage: "failed", error: error instanceof Error ? error.message : "Не удалось обработать архив." })
        }).catch(() => undefined);
      }
      setMessage(error instanceof Error ? error.message : "Не удалось обработать архив.");
    } finally {
      setBusy(false);
    }
  }

  return <section className="upload-panel">
    <div className="upload-heading"><div><div className="eyebrow"><span className="dot"/> ПАКЕТНАЯ ПУБЛИКАЦИЯ</div><h2>Загрузка видео из ZIP</h2><p>Загрузи один архив — каждый видеофайл станет отдельной публикацией. Название берётся из имени файла.</p></div></div>
    <div className="schedule-settings">
      <div className="schedule-title"><strong>Расписание публикаций</strong><span>Часовой пояс: {timezone}</span></div>
      <label className="schedule-field"><span>Когда начать</span><input type="datetime-local" value={startAt} onChange={event => setStartAt(event.target.value)} disabled={busy}/></label>
      <label className="schedule-field"><span>Интервал между видео (минуты)</span><input type="number" min="1" max="10080" value={intervalMinutes} onChange={event => setIntervalMinutes(event.target.value)} disabled={busy}/></label>
      <div className="quiet-settings">
        <label className="quiet-toggle"><input type="checkbox" checked={quietEnabled} onChange={event => setQuietEnabled(event.target.checked)} disabled={busy}/><span><strong>Не публиковать в тихий период</strong><small>Очередь автоматически продолжится после его окончания.</small></span></label>
        {quietEnabled && <div className="quiet-times"><label className="schedule-field"><span>Начало</span><input type="time" value={quietStart} onChange={event => setQuietStart(event.target.value)} disabled={busy}/></label><label className="schedule-field"><span>Окончание</span><input type="time" value={quietEnd} onChange={event => setQuietEnd(event.target.value)} disabled={busy}/></label></div>}
      </div>
      <p className="schedule-note">Например: начало в 09:00, интервал 60 минут, тихий период с 23:00 до 08:00. Время рассчитывается по часовому поясу устройства.</p>
    </div>
    <input ref={inputRef} type="file" accept=".zip,application/zip" hidden disabled={busy} onChange={event => handleFile(event.target.files?.[0])}/>
    <button className="drop-zone" type="button" disabled={busy} onClick={() => inputRef.current?.click()}>
      <span className="drop-icon">ZIP</span><strong>{busy ? "Обрабатываем архив…" : "Выбрать ZIP-архив"}</strong><span>Нажми, чтобы выбрать файл · до 2 ГБ</span>
    </button>
    {busy && <div className="progress-track"><div className="progress-fill" style={{ width: `${progress}%` }}/></div>}
    {message && <p className="upload-message" role="status">{message}</p>}
    {items.length > 0 && <div className="upload-list"><div className="upload-list-head"><strong>Видео в архиве</strong><span>{items.filter(item => item.status === "Добавлено в очередь").length} / {items.length}</span></div>{items.map((item, index) => <div className="upload-item" key={index}><div><strong>{item.name.replace(/\.[^.]+$/, "")}</strong><small>{formatSize(item.size)}{item.scheduledAt ? ` · ${new Intl.DateTimeFormat(undefined, { dateStyle: "short", timeStyle: "short" }).format(new Date(item.scheduledAt))}` : ""}</small></div><span>{item.status}</span></div>)}</div>}
    <p className="upload-hint">Поддерживаются MP4, MOV, M4V, WEBM, MPEG, AVI, WMV, 3GP и MKV. Видео отправляются в очередь последовательно и по умолчанию получают статус «Приватное».</p>
  </section>;
}
