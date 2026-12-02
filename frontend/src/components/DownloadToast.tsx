import { useEffect, useRef, useState } from "react";
import { DOWNLOAD_EVENT } from "../api/client";
import { Icon } from "./Icon";
import "./DownloadToast.css";

const VISIBLE_MS = 2600;

/** Confirms that a download started, for both generated files and download links. */
export function DownloadToast() {
  const [name, setName] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    const show = (fileName: string) => {
      setName(fileName);
      setVisible(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setVisible(false), VISIBLE_MS);
    };
    const onDownload = (event: Event) => {
      const detail = (event as CustomEvent<{ name?: string }>).detail;
      show(detail?.name || "файл");
    };
    const onClick = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[download]") : null;
      if (link) show(link.getAttribute("download") || link.pathname.split("/").pop() || "файл");
    };
    window.addEventListener(DOWNLOAD_EVENT, onDownload);
    document.addEventListener("click", onClick);
    return () => {
      window.removeEventListener(DOWNLOAD_EVENT, onDownload);
      document.removeEventListener("click", onClick);
      window.clearTimeout(timer.current);
    };
  }, []);

  return (
    <div className="download-toast" data-visible={visible || undefined} role="status" aria-live="polite">
      {name && <><Icon name="check" size={16} /><span>Скачивание начато</span><code>{name}</code></>}
    </div>
  );
}
