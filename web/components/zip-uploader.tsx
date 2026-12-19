"use client";

import { useRef, useState } from "react";
import { unzipSync } from "fflate";

type Item = { name: string; size: number; status: string };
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

export default function ZipUploader() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [progress, setProgress] = useState(0);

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
    setBusy(true);
    try {
      const archive = unzipSync(new Uint8Array(await file.arrayBuffer()));
      const videos = Object.entries(archive).filter(([name, data]) =>
        !name.endsWith("/") && !name.startsWith("__MACOSX/") && !name.split("/").some(part => part.startsWith(".")) &&
        isVideo(name) && data.length > 0
      );
      if (!videos.length) throw new Error("В архиве не найдено видео. Поддерживаются MP4, MOV, M4V, WEBM, MPEG, AVI, WMV, 3GP и MKV.");
      const totalBytes = videos.reduce((sum, [, data]) => sum + data.length, 0);
      if (totalBytes > 5 * 1024 * 1024 * 1024) throw new Error("Суммарный размер распакованных видео больше 5 ГБ.");
      setItems(videos.map(([name, data]) => ({ name: name.split("/").pop() || name, size: data.length, status: "Ожидает" })));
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
          body: JSON.stringify({ key: signed.key, filename })
        });
        const result = await complete.json();
        if (!complete.ok) throw new Error(result.error || `Не удалось добавить ${filename} в очередь.`);
        setItems(current => current.map((item, index) => index === i ? { ...item, status: "Добавлено в очередь" } : item));
        setProgress(Math.round(((i + 1) / videos.length) * 100));
      }
      setMessage(`Готово: ${videos.length} видео добавлено в очередь публикации.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Не удалось обработать архив.");
    } finally {
      setBusy(false);
    }
  }

  return <section className="upload-panel">
    <div className="upload-heading"><div><div className="eyebrow"><span className="dot"/> ПАКЕТНАЯ ПУБЛИКАЦИЯ</div><h2>Загрузка видео из ZIP</h2><p>Загрузи один архив — каждый видеофайл станет отдельной публикацией. Название берётся из имени файла.</p></div></div>
    <input ref={inputRef} type="file" accept=".zip,application/zip" hidden disabled={busy} onChange={event => handleFile(event.target.files?.[0])}/>
    <button className="drop-zone" type="button" disabled={busy} onClick={() => inputRef.current?.click()}>
      <span className="drop-icon">ZIP</span><strong>{busy ? "Обрабатываем архив…" : "Выбрать ZIP-архив"}</strong><span>Нажми, чтобы выбрать файл · до 2 ГБ</span>
    </button>
    {busy && <div className="progress-track"><div className="progress-fill" style={{ width: `${progress}%` }}/></div>}
    {message && <p className="upload-message" role="status">{message}</p>}
    {items.length > 0 && <div className="upload-list"><div className="upload-list-head"><strong>Видео в архиве</strong><span>{items.filter(item => item.status === "Добавлено в очередь").length} / {items.length}</span></div>{items.map((item, index) => <div className="upload-item" key={index}><div><strong>{item.name.replace(/\\.[^.]+$/, "")}</strong><small>{formatSize(item.size)}</small></div><span>{item.status}</span></div>)}</div>}
    <p className="upload-hint">Поддерживаются MP4, MOV, M4V, WEBM, MPEG, AVI, WMV, 3GP и MKV. Видео отправляются в очередь последовательно и по умолчанию получают статус «Приватное».</p>
  </section>;
}
