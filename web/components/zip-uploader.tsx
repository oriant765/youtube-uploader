"use client";

import { useRef, useState } from "react";

async function readJsonResponse(response: Response) {
  const text = await response.text();
  if (!text) throw new Error(`Сервер вернул пустой ответ (HTTP ${response.status}). Проверь деплой и логи API.`);
  try { return JSON.parse(text) as Record<string, unknown>; }
  catch { throw new Error(`Сервер вернул некорректный ответ (HTTP ${response.status}): ${text.slice(0, 180)}`); }
}

function formatSize(bytes: number) {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} КБ`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} МБ`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} ГБ`;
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
function uploadArchive(url: string, file: File, onProgress: (loaded: number, total: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("Content-Type", "application/zip");
    xhr.upload.onprogress = event => {
      if (event.lengthComputable) onProgress(event.loaded, event.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error(`Хранилище отклонило архив (HTTP ${xhr.status}).`));
    };
    xhr.onerror = () => reject(new Error("Не удалось передать архив в хранилище. Возможно, для storage ещё не разрешён CORS для сайта."));
    xhr.onabort = () => reject(new Error("Загрузка архива отменена."));
    xhr.send(file);
  });
}

export default function ZipUploader() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [progress, setProgress] = useState(0);
  const [sentBytes, setSentBytes] = useState(0);
  const [totalBytes, setTotalBytes] = useState(0);
  const [phase, setPhase] = useState("");
  const [startAt, setStartAt] = useState(() => toLocalInputValue(new Date(Date.now() + 5 * 60000)));
  const [intervalMinutes, setIntervalMinutes] = useState("60");
  const [quietEnabled, setQuietEnabled] = useState(true);
  const [quietStart, setQuietStart] = useState("23:00");
  const [quietEnd, setQuietEnd] = useState("08:00");
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "местное время";

  async function handleFile(file?: File) {
    if (!file) return;
    setMessage("");
    setProgress(0);
    setSentBytes(0);
    setTotalBytes(file.size);
    setPhase("");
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
      setPhase("Подготавливаем проект и расписание…");
      const schedule = buildSchedule(1000, firstAt, interval, quietEnabled, quietStart, quietEnd);
      const projectResponse = await fetch("/api/projects", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ archiveName: file.name, schedule: schedule.map(date => date.toISOString()) })
      });
      const projectData = await readJsonResponse(projectResponse);
      if (!projectResponse.ok) throw new Error(typeof projectData.error === "string" ? projectData.error : "Не удалось создать проект.");
      projectId = projectData.projectId as string;

      setPhase("Получаем защищённую ссылку на загрузку…");
      const presign = await fetch("/api/uploads/archive/presign", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ projectId, size: file.size })
      });
      const signed = await readJsonResponse(presign);
      if (!presign.ok) throw new Error(typeof signed.error === "string" ? signed.error : "Не удалось подготовить загрузку архива.");

      setPhase("Загружаем ZIP-архив в storage…");
      if (typeof signed.uploadUrl !== "string" || typeof signed.key !== "string") throw new Error("Сервер не вернул ссылку для загрузки архива.");
      await uploadArchive(signed.uploadUrl, file, (loaded, total) => {
        setSentBytes(loaded);
        setTotalBytes(total);
        setProgress(Math.min(100, Math.round((loaded / total) * 100)));
      });

      setProgress(100);
      setSentBytes(file.size);
      setPhase("Архив сохранён. Передаём его Worker для распаковки…");
      const complete = await fetch("/api/uploads/archive/complete", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ projectId, key: signed.key })
      });
      const result = await readJsonResponse(complete);
      if (!complete.ok) throw new Error(typeof result.error === "string" ? result.error : "Архив загружен, но не удалось передать его Worker.");
      setPhase("Worker распаковывает архив и отправляет видео в хранилище.");
      setMessage(`Архив «${file.name}» полностью загружен. Теперь Worker распаковывает видео на сервере и добавляет их в очередь.`);
    } catch (error) {
      if (projectId) {
        await fetch("/api/projects", {
          method: "PATCH", headers: { "content-type": "application/json" },
          body: JSON.stringify({ projectId, stage: "failed", error: error instanceof Error ? error.message : "Не удалось загрузить архив." })
        }).catch(() => undefined);
      }
      setPhase("");
      setMessage(error instanceof Error ? error.message : "Не удалось загрузить архив.");
    } finally {
      setBusy(false);
    }
  }

  return <section className="upload-panel">
    <div className="upload-heading"><div><div className="eyebrow"><span className="dot"/> ПАКЕТНАЯ ПУБЛИКАЦИЯ</div><h2>Загрузка видео из ZIP</h2><p>Загрузи ZIP с Shorts длительностью до 3 минут. Архив сохранится в хранилище, а Worker распакует его на сервере и подготовит видео к публикации.</p></div></div>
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
      <span className="drop-icon">ZIP</span><strong>{busy ? "Загружаем архив…" : "Выбрать ZIP-архив"}</strong><span>Нажми, чтобы выбрать файл · до 2 ГБ</span>
    </button>
    {(busy || progress > 0) && <div className="archive-upload-progress">
      <div className="archive-progress-top"><strong>{phase || "Архив загружен"}</strong><span>{progress}%</span></div>
      <div className="progress-track"><div className="progress-fill" style={{ width: `${progress}%` }}/></div>
      <div className="archive-progress-meta"><span>{formatSize(sentBytes)} из {formatSize(totalBytes)}</span><span>{totalBytes ? formatSize(Math.max(0, totalBytes - sentBytes)) + " осталось" : ""}</span></div>
    </div>}
    {message && <p className="upload-message" role="status">{message}</p>}
    <p className="upload-hint"><strong>Правила видео:</strong> загружаются Shorts длительностью до 3 минут. Название каждого ролика берётся из имени видеофайла (без расширения). Широкие видео Worker преобразует в вертикальный формат 9:16 с размытым фоном. <br/>Архив передаётся одним файлом напрямую в storage. После завершения загрузки серверный Worker распаковывает его; поддерживаются MP4, MOV, M4V, WEBM, MPEG, AVI, WMV, 3GP и MKV. Максимум архива — 2 ГБ, суммарный размер распакованных видео — 5 ГБ.</p>
  </section>;
}
