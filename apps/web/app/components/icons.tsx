import type { SVGProps } from "react";

type IconName =
  | "projects"
  | "usage"
  | "upload"
  | "video"
  | "sparkles"
  | "download"
  | "edit"
  | "play"
  | "refresh"
  | "logout"
  | "plus"
  | "check"
  | "clock"
  | "alert"
  | "menu"
  | "close"
  | "chevron";
const paths: Record<IconName, React.ReactNode> = {
  projects: (
    <>
      <path d="M4 5.5h6l2 2h8v11H4z" />
      <path d="M4 9.5h16" />
    </>
  ),
  usage: (
    <>
      <path d="M5 19V9" />
      <path d="M12 19V5" />
      <path d="M19 19v-7" />
    </>
  ),
  upload: (
    <>
      <path d="M12 16V4m0 0-4 4m4-4 4 4" />
      <path d="M4 16v4h16v-4" />
    </>
  ),
  video: (
    <>
      <rect x="3" y="5" width="15" height="14" rx="2" />
      <path d="m18 10 3-2v8l-3-2" />
    </>
  ),
  sparkles: (
    <>
      <path d="m12 3 1.4 4.1L17.5 8.5l-4.1 1.4L12 14l-1.4-4.1-4.1-1.4 4.1-1.4z" />
      <path d="m18.5 15 .7 2.3 2.3.7-2.3.7-.7 2.3-.7-2.3-2.3-.7 2.3-.7z" />
    </>
  ),
  download: (
    <>
      <path d="M12 4v11m0 0 4-4m-4 4-4-4" />
      <path d="M4 20h16" />
    </>
  ),
  edit: (
    <>
      <path d="m4 20 4.2-1 10.3-10.3-3.2-3.2L5 15.8z" />
      <path d="m13.8 7 3.2 3.2" />
    </>
  ),
  play: <path d="m9 6 9 6-9 6z" />,
  refresh: (
    <>
      <path d="M20 7v5h-5" />
      <path d="M19 12a7 7 0 1 0-2 5" />
    </>
  ),
  logout: (
    <>
      <path d="M10 4H4v16h6" />
      <path d="M14 8l4 4-4 4m4-4H8" />
    </>
  ),
  plus: (
    <>
      <path d="M12 5v14M5 12h14" />
    </>
  ),
  check: <path d="m5 12 4 4L19 6" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  alert: (
    <>
      <path d="M12 4 3 20h18z" />
      <path d="M12 9v5m0 3v.01" />
    </>
  ),
  menu: (
    <>
      <path d="M4 7h16M4 12h16M4 17h16" />
    </>
  ),
  close: (
    <>
      <path d="m6 6 12 12M18 6 6 18" />
    </>
  ),
  chevron: <path d="m9 6 6 6-6 6" />
};
export function Icon({
  name,
  ...props
}: { name: IconName } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      {paths[name]}
    </svg>
  );
}
