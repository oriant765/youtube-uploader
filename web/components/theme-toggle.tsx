"use client";
import { useEffect, useState } from "react";
export default function ThemeToggle(){
 const [theme,setTheme]=useState<"light"|"dark">("light");
 useEffect(()=>{const saved=localStorage.getItem("oriant-panel-theme");const initial=saved==="dark"?"dark":"light";setTheme(initial);document.documentElement.dataset.theme=initial;},[]);
 function change(){const next=theme==="dark"?"light":"dark";setTheme(next);document.documentElement.dataset.theme=next;localStorage.setItem("oriant-panel-theme",next);}
 return <button className="theme-toggle" type="button" onClick={change} aria-label={theme==="dark"?"Включить светлую тему":"Включить тёмную тему"} title={theme==="dark"?"Светлая тема":"Тёмная тема"}>{theme==="dark"?"☼":"☾"}</button>;
}