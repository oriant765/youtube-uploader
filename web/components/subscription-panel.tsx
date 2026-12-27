"use client";

import { useCallback, useEffect, useState } from "react";

type Status = {
  hasAccess: boolean;
  accessUntil: string | null;
  accessType: "trial" | "paid" | null;
  resumeRequired: boolean;
  latestPayment: { status: string; paidAt: string | null } | null;
};

function formatDate(value: string) {
  return new Intl.DateTimeFormat("ru-RU", { dateStyle: "long", timeStyle: "short" }).format(new Date(value));
}

export default function SubscriptionPanel() {
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    const response = await fetch("/api/subscription/status", { cache: "no-store" });
    if (!response.ok) throw new Error("Не удалось получить состояние подписки.");
    setStatus(await response.json());
  }, []);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const response = await fetch("/api/subscription/status", { cache: "no-store" });
        if (response.ok && active) setStatus(await response.json());
      } catch { /* Retry on the next poll. */ }
    };
    void load();
    const timer = window.setInterval(() => void load(), 15000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);

  async function pay() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/subscription/create-payment", { method: "POST" });
      const data = await response.json();
      if (!response.ok || typeof data.confirmationUrl !== "string") throw new Error(data.error || "Не удалось создать платёж.");
      window.location.assign(data.confirmationUrl);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка оплаты.");
      setBusy(false);
    }
  }

  async function resume() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/subscription/resume", { method: "POST" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Не удалось возобновить очередь.");
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось возобновить очередь.");
    } finally {
      setBusy(false);
    }
  }

  return <section className="subscription-panel">
    <div className="eyebrow"><span className="dot"/> ПОДПИСКА</div>
    <div className="subscription-info">
      <div>
        <h2>{status?.hasAccess ? (status.accessType === "trial" ? "Бесплатный период активен" : "Подписка активна") : "Доступ приостановлен"}</h2>
        <p>{status?.accessUntil
          ? `${status.hasAccess ? "Доступ до" : "Доступ закончился"}: ${formatDate(status.accessUntil)}`
          : "Бесплатные 24 часа начнутся после успешного подключения YouTube."}</p>
        <small style={{ display: "block", marginBottom: "8px" }}>69 ₽ · 14 дней · продление вручную, без автосписаний</small>
      </div>
      {status?.hasAccess && status?.resumeRequired
        ? <button className="btn primary" type="button" disabled={busy || !status.hasAccess} onClick={resume}>{busy ? "Подождите…" : "Возобновить задачи"}</button>
        : <button className="btn primary" type="button" disabled={busy} onClick={pay}>{busy ? "Переходим к оплате…" : status?.hasAccess ? "Продлить подписку" : "Оплатить 14 дней — 69 ₽"}</button>}
    </div>
    {status?.latestPayment?.status === "succeeded" && <p className="subscription-note">Оплата подтверждена YooKassa. Подписка обновлена.</p>}
    {status?.latestPayment?.status === "pending" && <p className="subscription-note">Ожидаем подтверждение оплаты. Статус автоматически перепроверяется у YooKassa.</p>}
    {status?.resumeRequired && <p className="subscription-note">Нажми «Возобновить задачи», чтобы снова запустить ожидающие публикации. Уже начатые загрузки завершаются, а распаковка архивов продолжается независимо от подписки.</p>}
    {error && <p className="project-error">{error}</p>}
  </section>;
}
