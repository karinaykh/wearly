import { useEffect, useState } from "react";

/** Renders a Blob through an object URL and releases it when done. Always contain-fitted. */
export function BlobImage({ blob, alt, className }: { blob: Blob; alt: string; className?: string }) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);

  if (!url) return <span className={className} aria-hidden="true" />;
  return <img className={className} src={url} alt={alt} decoding="async" />;
}
