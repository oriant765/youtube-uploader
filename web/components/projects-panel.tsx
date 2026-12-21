"use client";

import { useEffect, useState } from "react";

type Video = { id: string; title: string; status: string; scheduledAt: string; videoId?: string | null; error?: string | null };
type Project = { id: string; archive_name: string; stage: string; total_videos: number; uploaded_videos: number; last_error?: string | null; created_at: string; videos: Video[] };

const stages = [
  ["archive_uploading", "Загрузка ZIP"],
  ["extracting", "Архив получен"],
  ["unpacking", "Распаковка"],
  ["uploading", "Видео в хранилище"],
  ["queued", "Очередь готова"],
  ["publishing", "Публикация"],
  ["completed", "Завершено"]
] as const;

function when(value: string) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}
function label(status: string) {
  if (status === "uploaded") return "Опубликовано";
  if (status === "processing") return "Загружается на YouTube";
  if (status === "failed") return "Ошибка";
  if (status === "cancelled") return "Отменено";
  return "Ожидает публикации";
}

export default function ProjectsPanel() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const response = await fetch("/api/projects", { cache: "no-store" });
        if (!response.ok) return;
        const data = await response.json();
        if (active) setProjects(data.projects ?? []);
      } finally {
        if (active) setLoaded(true);
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 4000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);

  return <section className="projects-panel">
    <div className="projects-heading">
      <div><div className="eyebrow"><span className="dot"/> LIVE WORKFLOW</div><h2>Проекты в обработке</h2><p>Здесь отображаются этапы обработки архивов и состояние каждого видео. Обновляется автоматически.</p></div>
      <span className="projects-count">{projects.filter(p => !["completed", "failed"].includes(p.stage)).length} активных</span>
    </div>
    {!loaded && <p className="projects-empty">Загружаем проекты…</p>}
    {loaded && projects.length === 0 && <p className="projects-empty">Пока нет проектов. Загруженные ZIP-архивы появятся здесь.</p>}
    <div className="projects-list">
      {projects.map(project => {
        const currentStage = project.stage === "failed" ? -1 : stages.findIndex(([key]) => key === project.stage);
        const videos = project.videos ?? [];
        const nextVideo = videos.find(video => video.status === "processing") ?? videos.find(video => video.status === "queued");
        const done = videos.filter(video => video.status === "uploaded").length;
        return <article className="project-card" key={project.id}>
          <div className="project-card-top">
            <div className="project-name"><strong>{project.archive_name}</strong><small>{when(project.created_at)} · {project.total_videos || videos.length} видео</small></div>
            <span className={`project-state ${project.stage === "failed" ? "is-error" : project.stage === "completed" ? "is-done" : ""}`}>{project.stage === "failed" ? "Ошибка" : project.stage === "completed" ? "Завершено" : project.stage === "archive_uploading" ? "Загрузка архива" : project.stage === "extracting" ? "Архив загружен" : project.stage === "unpacking" ? "Распаковка" : project.stage === "publishing" ? "Публикация" : project.stage === "queued" ? "В очереди" : project.stage === "uploading" ? "Сохранение видео" : "Обработка"}</span>
          </div>
          <div className="project-steps">
            {stages.map(([key, title], index) => {
              const isDone = project.stage === "completed" || (currentStage >= 0 && index < currentStage);
              const isCurrent = project.stage === key;
              return <div className={`project-step ${isDone ? "done" : ""} ${isCurrent ? "current" : ""} ${project.stage === "failed" && index === Math.max(0, currentStage) ? "failed" : ""}`} key={key}>
                <span className="step-marker">{isDone ? "✓" : index + 1}</span><span>{title}</span>
              </div>;
            })}
          </div>
          <div className="project-progress-line"><span style={{ width: `${project.total_videos ? Math.round((done / project.total_videos) * 100) : project.stage === "completed" ? 100 : 0}%` }}/></div>
          <div className="project-summary">
            <span>{project.stage === "completed"
              ? `✓ Все ${project.total_videos} из ${project.total_videos} видео опубликованы на YouTube. Временные файлы и записи очереди очищены.`
              : project.total_videos
                ? `${project.uploaded_videos} из ${project.total_videos} видео сохранено в хранилище · ${done} опубликовано`
                : project.stage === "archive_uploading" ? "Загрузка ZIP-архива в хранилище" : "Подготовка списка видео"}</span>
            {nextVideo && <span>Следующее: <strong>{nextVideo.title}</strong> · {nextVideo.status === "processing" ? "сейчас" : when(nextVideo.scheduledAt)}</span>}
          </div>
          {project.last_error && <p className="project-error">{project.last_error}</p>}
          {videos.length > 0 && <details className="project-videos"><summary>Видео проекта ({videos.length})</summary>
            {videos.map(video => <div className="project-video" key={video.id}>
              <div><strong>{video.title}</strong><small>{when(video.scheduledAt)}</small></div>
              <span className={video.status === "failed" ? "video-failed" : video.status === "uploaded" ? "video-done" : ""}>{label(video.status)}</span>
            </div>)}
          </details>}
        </article>;
      })}
    </div>
  </section>;
}
