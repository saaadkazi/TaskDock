interface IconProps {
  size?: number;
  className?: string;
}

function Svg({
  size = 16,
  className,
  children
}: IconProps & { children: React.ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className ? `td-icon ${className}` : 'td-icon'}
    >
      {children}
    </svg>
  );
}

export function IconPlus(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M10 4.5v11M4.5 10h11" />
    </Svg>
  );
}

export function IconPlay(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M6.5 4.75l9 5.25-9 5.25V4.75z" fill="currentColor" stroke="none" />
    </Svg>
  );
}

export function IconCheckSquare(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3.5" y="3.5" width="13" height="13" rx="2.5" />
      <path d="M7 10.2l2 2 4-4.2" />
    </Svg>
  );
}

export function IconFolder(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M3 6.2A1.7 1.7 0 014.7 4.5h3.5l1.6 1.8h5.5A1.7 1.7 0 0117 8v6.3a1.7 1.7 0 01-1.7 1.7H4.7A1.7 1.7 0 013 14.3V6.2z" />
    </Svg>
  );
}

export function IconCodeFolder(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="2.75" y="4" width="14.5" height="12" rx="2" />
      <path d="M8 8.2L5.8 10 8 11.8M12 8.2l2.2 1.8-2.2 1.8" />
    </Svg>
  );
}

export function IconFile(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M5.5 3.25h6.2L15.5 7v9.75a1 1 0 01-1 1h-9a1 1 0 01-1-1V4.25a1 1 0 011-1z" />
      <path d="M11.5 3.25V7.2h4" />
    </Svg>
  );
}

export function IconDesktopApp(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3" y="3.5" width="14" height="13" rx="2.2" />
      <path d="M3 7.5h14M6.2 5.5h.01M8.6 5.5h.01" />
    </Svg>
  );
}

export function IconTerminal(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="2.75" y="3.75" width="14.5" height="12.5" rx="2.2" />
      <path d="M6.2 8.2l2.5 2-2.5 2M10.5 12.2h3.3" />
    </Svg>
  );
}

export function IconGlobe(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="10" cy="10" r="6.75" />
      <path d="M3.5 10h13M10 3.25c1.9 1.8 2.9 4.1 2.9 6.75s-1 4.95-2.9 6.75c-1.9-1.8-2.9-4.1-2.9-6.75s1-4.95 2.9-6.75z" />
    </Svg>
  );
}

export function IconWordDoc(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M5.5 3.25h6.2L15.5 7v9.75a1 1 0 01-1 1h-9a1 1 0 01-1-1V4.25a1 1 0 011-1z" />
      <path d="M7.2 10h5.6M7.2 12.8h4" />
    </Svg>
  );
}

export function IconShortcut(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M11.5 4.5h4v4M15.5 4.5l-6 6" />
      <path d="M14.5 11.2v3.3a1.5 1.5 0 01-1.5 1.5H5.5A1.5 1.5 0 014 14.5V7a1.5 1.5 0 011.5-1.5h3.3" />
    </Svg>
  );
}

export function IconUser(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="10" cy="7.2" r="3" />
      <path d="M4.5 16c.8-2.6 2.9-4 5.5-4s4.7 1.4 5.5 4" />
    </Svg>
  );
}

export function IconPuzzle(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M8.5 3.5a1.5 1.5 0 013 0V5h3a1.5 1.5 0 011.5 1.5v3h-1.5a1.5 1.5 0 000 3H16v3a1.5 1.5 0 01-1.5 1.5h-9A1.5 1.5 0 014 15.5v-9A1.5 1.5 0 015.5 5h3V3.5z" />
    </Svg>
  );
}

export function IconEdit(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M13.5 3.8l2.7 2.7-8.7 8.7-3.3.6.6-3.3 8.7-8.7z" />
    </Svg>
  );
}

export function IconTrash(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4.5 6h11M8 6V4.4a.9.9 0 01.9-.9h2.2a.9.9 0 01.9.9V6M6 6l.7 9.6a1.1 1.1 0 001.1 1h4.4a1.1 1.1 0 001.1-1L14 6" />
    </Svg>
  );
}

export function IconClose(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M5.5 5.5l9 9M14.5 5.5l-9 9" />
    </Svg>
  );
}

export function IconLayers(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M10 3.5L3.5 7 10 10.5 16.5 7 10 3.5z" />
      <path d="M3.5 10.5L10 14l6.5-3.5M3.5 13.8L10 17.3l6.5-3.5" />
    </Svg>
  );
}

export function IconExternalWindow(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3" y="4" width="14" height="12" rx="2" />
      <path d="M3 7.5h14M10 10.5l3-3M10.8 7.5H13v2.2" />
    </Svg>
  );
}

export function IconVolume(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M3.5 8h2.8L10 5v10l-3.7-3H3.5V8z" />
      <path d="M13 7.2a4 4 0 010 5.6M15.4 5.2a7 7 0 010 9.6" />
    </Svg>
  );
}
