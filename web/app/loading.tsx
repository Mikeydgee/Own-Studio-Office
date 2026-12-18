export default function Loading() {
  return (
    <div className="page-loader" role="status" aria-live="polite">
      <picture>
        <source media="(prefers-reduced-motion: reduce)" srcSet="/own-loader-still.svg" />
        <img src="/own-loader.svg" alt="Loading Studio Desk" width={1000} height={500} />
      </picture>
    </div>
  );
}
