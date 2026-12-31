"use client";

import { useState } from "react";

type Props = {
  src?: string | null;
  className: string;
  alt?: string;
  fallback?: string;
};

export default function ChannelAvatar({ src, className, alt = "Аватар YouTube-канала", fallback = "YT" }: Props) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return <span className={className + " channel-avatar-fallback"} aria-label={alt}>{fallback}</span>;
  }
  return <img
    className={className}
    src={src}
    alt={alt}
    referrerPolicy="no-referrer"
    onError={() => setFailed(true)}
  />;
}
