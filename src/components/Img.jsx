import { useLayoutEffect, useRef, useState, memo } from 'react';
import { decode } from 'blurhash';

const SIZE = 16; // plenty for a blur, and a quarter of the work of 32
const hashCache = new Map();
function hashToDataUrl(hash) {
  if (hashCache.has(hash)) return hashCache.get(hash);
  let url = null;
  try {
    const pixels = decode(hash, SIZE, SIZE);
    const c = document.createElement('canvas');
    c.width = c.height = SIZE;
    const ctx = c.getContext('2d');
    const data = ctx.createImageData(SIZE, SIZE);
    data.data.set(pixels);
    ctx.putImageData(data, 0, 0);
    url = c.toDataURL();
  } catch {
    /* no placeholder */
  }
  hashCache.set(hash, url);
  if (hashCache.size > 1000) hashCache.delete(hashCache.keys().next().value);
  return url;
}

const seen = new Set(); // shown before in this session: no fade the next time

/**
 * Image with a blurhash placeholder and a soft fade-in the first time it loads.
 * `under`: URL of a smaller copy that is already loaded, drawn until this one is ready.
 */
export const Img = memo(function Img({ src, alt = '', className = '', eager = false, fallback = null, style, under }) {
  const url = src?.url;
  const ref = useRef(null);
  const [loaded, setLoaded] = useState(null); // the URL that has loaded
  const [failed, setFailed] = useState(null);
  const ready = loaded === url || seen.has(url);

  useLayoutEffect(() => {
    const el = ref.current;
    if (el?.complete && el.naturalWidth) {
      seen.add(url); // came straight from memory
      el.classList.add('instant');
      setLoaded(url);
    }
  }, [url]);

  if (!url || failed === url) return <div className={`img ${className} img-empty`} style={style}>{fallback}</div>;
  const placeholder = under || (src.blurhash && !ready ? hashToDataUrl(src.blurhash) : null);
  return (
    <div className={`img ${className}`} style={{ ...style, backgroundImage: placeholder ? `url("${placeholder}")` : undefined }}>
      <img
        key={url}
        ref={ref}
        src={url}
        alt={alt}
        draggable={false}
        loading={eager ? 'eager' : 'lazy'}
        decoding="async"
        className={loaded === url ? 'loaded' : ready ? 'loaded instant' : ''}
        onLoad={() => {
          seen.add(url);
          setLoaded(url);
        }}
        onError={() => setFailed(url)}
      />
    </div>
  );
});
