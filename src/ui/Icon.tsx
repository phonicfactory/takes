const PATHS = {
  play: "M7 4v16l13-8z",
  pause: "M6 4h4v16H6zM14 4h4v16h-4z",
  stop: "M5 5h14v14H5z",
  mark: "M6 3h12v18l-6-4.5L6 21z",
  keep: "M3 4h18v5H3zM5 11h14v9H5zM9.5 13v2h5v-2z",
  task: "M9.2 18.6 3 12.4l2.3-2.3 3.9 3.9L18.7 4.5 21 6.8z",
  send: "M12 2l6 6h-4v8h-4V8H6zM4 14h3v5h10v-5h3v8H4z",
  person: "M12 3a4.500 4.500 0 1 1 0 9 4.500 4.500 0 0 1 0-9zM3.500 21c0-5 3.500-7.500 8.500-7.500s8.500 2.500 8.500 7.500z",
  fold: "M5 8.500 12 15.500 19 8.500 21 10.500 12 19.500 3 10.500z",
  back: "M14.5 4 17 6.5 11.500 12 17 17.500 14.500 20 6.500 12z",
} as const;

export const Icon = ({ name }: { name: keyof typeof PATHS }) => (
  <svg className="icon" viewBox="0 0 24 24" aria-hidden>
    <path d={PATHS[name]} />
  </svg>
);
