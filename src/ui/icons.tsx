/**
 * Hand-drawn inline SVG icons. 24x24, 1.5 stroke, round joins.
 * No icon library: every glyph here is drawn for this editor so the chrome
 * reads like a cutting room, not a dashboard template.
 *
 * Colour: currentColor only. Icons never carry colour themselves.
 */
import type { ReactNode, SVGProps } from 'react';

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'children'> {
  /** px, default 18 */
  size?: number;
}

function Icon({ size = 18, children, ...rest }: IconProps & { children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {children}
    </svg>
  );
}

export const IconPlay = (p: IconProps) => (
  <Icon {...p}>
    <path d="M8.6 5.9v12.2a.6.6 0 0 0 .92.5l9.4-6.1a.6.6 0 0 0 0-1L9.52 5.4a.6.6 0 0 0-.92.5Z" />
  </Icon>
);

export const IconPause = (p: IconProps) => (
  <Icon {...p}>
    <path d="M9 5.5v13M15 5.5v13" />
  </Icon>
);

export const IconStepBack = (p: IconProps) => (
  <Icon {...p}>
    <path d="M7.2 5.5v13" />
    <path d="M18.6 6.3 10.4 12l8.2 5.7Z" />
  </Icon>
);

export const IconStepForward = (p: IconProps) => (
  <Icon {...p}>
    <path d="M16.8 5.5v13" />
    <path d="M5.4 6.3 13.6 12l-8.2 5.7Z" />
  </Icon>
);

export const IconLoop = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4.6 11.2V9.4A4.4 4.4 0 0 1 9 5h8.4" />
    <path d="m14.9 2.6 2.6 2.5-2.6 2.5" />
    <path d="M19.4 12.8v1.8A4.4 4.4 0 0 1 15 19H6.6" />
    <path d="m9.1 16.5-2.6 2.5 2.6 2.5" />
  </Icon>
);

export const IconUndo = (p: IconProps) => (
  <Icon {...p}>
    <path d="M9 4.6 4.6 9 9 13.4" />
    <path d="M4.6 9h9.6a5.1 5.1 0 0 1 0 10.2H8.4" />
  </Icon>
);

export const IconRedo = (p: IconProps) => (
  <Icon {...p}>
    <path d="M15 4.6 19.4 9 15 13.4" />
    <path d="M19.4 9H9.8a5.1 5.1 0 0 0 0 10.2h5.8" />
  </Icon>
);

export const IconChevronDown = (p: IconProps) => (
  <Icon {...p}>
    <path d="m6.5 9.5 5.5 5.5 5.5-5.5" />
  </Icon>
);

export const IconChevronUp = (p: IconProps) => (
  <Icon {...p}>
    <path d="m6.5 14.5 5.5-5.5 5.5 5.5" />
  </Icon>
);

export const IconChevronLeft = (p: IconProps) => (
  <Icon {...p}>
    <path d="M14.5 6.5 9 12l5.5 5.5" />
  </Icon>
);

export const IconChevronRight = (p: IconProps) => (
  <Icon {...p}>
    <path d="M9.5 6.5 15 12l-5.5 5.5" />
  </Icon>
);

export const IconPlus = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 5.5v13M5.5 12h13" />
  </Icon>
);

export const IconMinus = (p: IconProps) => (
  <Icon {...p}>
    <path d="M5.5 12h13" />
  </Icon>
);

export const IconClose = (p: IconProps) => (
  <Icon {...p}>
    <path d="M6.2 6.2l11.6 11.6M17.8 6.2 6.2 17.8" />
  </Icon>
);

export const IconSearch = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="10.6" cy="10.6" r="6" />
    <path d="m15.2 15.2 4.4 4.4" />
  </Icon>
);

export const IconFolder = (p: IconProps) => (
  <Icon {...p}>
    <path d="M3.6 7.4a1.1 1.1 0 0 1 1.1-1.1h4.1l1.9 2.3h8.6a1.1 1.1 0 0 1 1.1 1.1v8.6a1.1 1.1 0 0 1-1.1 1.1H4.7a1.1 1.1 0 0 1-1.1-1.1Z" />
    <path d="M3.6 11h16.8" />
  </Icon>
);

export const IconFilm = (p: IconProps) => (
  <Icon {...p}>
    <rect x="3.4" y="5" width="17.2" height="14" rx="1.2" />
    <path d="M7.6 5v14M16.4 5v14M3.4 9.2h4.2M3.4 14.8h4.2M16.4 9.2h4.2M16.4 14.8h4.2" />
  </Icon>
);

export const IconImage = (p: IconProps) => (
  <Icon {...p}>
    <rect x="3.5" y="4.5" width="17" height="15" rx="1.2" />
    <circle cx="9" cy="9.8" r="1.6" />
    <path d="m4.6 16.6 4.5-4.2 3.5 3.2 3-2.6 3.8 3.6" />
  </Icon>
);

export const IconAudio = (p: IconProps) => (
  <Icon {...p}>
    <path d="M3.8 10v4M7.6 7.2v9.6M11.4 4.6v14.8M15.2 7.6v8.8M19 10v4" />
  </Icon>
);

export const IconCaptions = (p: IconProps) => (
  <Icon {...p}>
    <rect x="3.4" y="5.4" width="17.2" height="13.2" rx="1.5" />
    <path d="M7.2 10.4h4.2M7.2 13.6h6.2M13.6 10.4h3.2M15.4 13.6h1.4" />
  </Icon>
);

export const IconAgent = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="12" cy="5.4" r="2.2" />
    <circle cx="5.8" cy="18.4" r="2.2" />
    <circle cx="18.2" cy="18.4" r="2.2" />
    <path d="M12 7.6v3.2M11.2 11.6 7 16.4M12.8 11.6l4.2 4.8" />
  </Icon>
);

export const IconMotion = (p: IconProps) => (
  <Icon {...p}>
    <path d="M3.2 15.6c2.1-6.6 3.9-6.6 6 0s3.9 6.6 6 0 3.4-6.4 5.6-4.4" />
    <circle cx="17.4" cy="13.4" r="1.1" fill="currentColor" stroke="none" />
  </Icon>
);

export const IconScissors = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="6.4" cy="6.8" r="2.3" />
    <circle cx="6.4" cy="17.2" r="2.3" />
    <path d="M8.4 8.4 19.8 18.6M8.4 15.6 19.8 5.4" />
  </Icon>
);

export const IconTrash = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4.4 6.9h15.2M9.4 6.9V4.7h5.2v2.2" />
    <path d="M6.5 6.9 7.4 19a1.2 1.2 0 0 0 1.2 1.1h6.8a1.2 1.2 0 0 0 1.2-1.1l.9-12.1" />
    <path d="M10.2 10.4v6.2M13.8 10.4v6.2" />
  </Icon>
);

export const IconDuplicate = (p: IconProps) => (
  <Icon {...p}>
    <rect x="8.6" y="8.6" width="11.8" height="11.8" rx="1.4" />
    <path d="M15.4 8.6V5.6a1.2 1.2 0 0 0-1.2-1.2H4.8a1.2 1.2 0 0 0-1.2 1.2v9.4a1.2 1.2 0 0 0 1.2 1.2h3" />
  </Icon>
);

export const IconLock = (p: IconProps) => (
  <Icon {...p}>
    <rect x="4.8" y="10.4" width="14.4" height="9.8" rx="1.4" />
    <path d="M8.2 10.4V8a3.8 3.8 0 0 1 7.6 0v2.4M12 13.8v2.8" />
  </Icon>
);

export const IconUnlock = (p: IconProps) => (
  <Icon {...p}>
    <rect x="4.8" y="10.4" width="14.4" height="9.8" rx="1.4" />
    <path d="M8.2 10.4V8a3.8 3.8 0 0 1 7.1-2M12 13.8v2.8" />
  </Icon>
);

export const IconEye = (p: IconProps) => (
  <Icon {...p}>
    <path d="M2.9 12S6.1 6.5 12 6.5 21.1 12 21.1 12 17.9 17.5 12 17.5 2.9 12 2.9 12Z" />
    <circle cx="12" cy="12" r="2.5" />
  </Icon>
);

export const IconEyeOff = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 4.4 20 20" />
    <path d="M9.7 6.9a10.4 10.4 0 0 1 2.3-.4c5.9 0 9.1 5.5 9.1 5.5a17.6 17.6 0 0 1-3.5 4.1M6.4 8.2A16.9 16.9 0 0 0 2.9 12s3.2 5.5 9.1 5.5a9.9 9.9 0 0 0 3.2-.5" />
  </Icon>
);

export const IconVolume = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 9.4h3.2L12 5.6v12.8L7.2 14.6H4Z" />
    <path d="M15.1 9.1a4.1 4.1 0 0 1 0 5.8M17.9 6.7a7.5 7.5 0 0 1 0 10.6" />
  </Icon>
);

export const IconVolumeOff = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 9.4h3.2L12 5.6v12.8L7.2 14.6H4Z" />
    <path d="m15.4 9.4 5.1 5.1M20.5 9.4l-5.1 5.1" />
  </Icon>
);

export const IconZoomIn = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="10.4" cy="10.4" r="6" />
    <path d="m15 15 4.6 4.6M8.2 10.4h4.4M10.4 8.2v4.4" />
  </Icon>
);

export const IconZoomOut = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="10.4" cy="10.4" r="6" />
    <path d="m15 15 4.6 4.6M8.2 10.4h4.4" />
  </Icon>
);

export const IconSettings = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 7.4h7.2M15.6 7.4h4.4M4 12h2.6M10.8 12h9.2M4 16.6h8.6M17 16.6h3" />
    <circle cx="13.2" cy="7.4" r="1.9" />
    <circle cx="8.6" cy="12" r="1.9" />
    <circle cx="14.8" cy="16.6" r="1.9" />
  </Icon>
);

export const IconExport = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 15.2V4.4M8.4 8l3.6-3.6L15.6 8" />
    <path d="M4.6 14.2v4a1.2 1.2 0 0 0 1.2 1.2h12.4a1.2 1.2 0 0 0 1.2-1.2v-4" />
  </Icon>
);

export const IconImport = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 4.4v10.8M8.4 11.6l3.6 3.6 3.6-3.6" />
    <path d="M4.6 14.2v4a1.2 1.2 0 0 0 1.2 1.2h12.4a1.2 1.2 0 0 0 1.2-1.2v-4" />
  </Icon>
);

export const IconFrame = (p: IconProps) => (
  <Icon {...p}>
    <rect x="3.6" y="5.4" width="16.8" height="13.2" rx="0.8" />
    <path d="M7.4 9.2h3.4M7.4 12.4h5.8" />
  </Icon>
);

export const IconAspect = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 9V4.6h4.4M20 9V4.6h-4.4M4 15v4.4h4.4M20 15v4.4h-4.4" />
  </Icon>
);

export const IconRotate = (p: IconProps) => (
  <Icon {...p}>
    <path d="M19.6 12a7.6 7.6 0 1 1-2.3-5.4" />
    <path d="M20.2 3.9v4.4h-4.4" />
  </Icon>
);

export const IconKeyframe = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 4.4 19.6 12 12 19.6 4.4 12Z" />
  </Icon>
);

export const IconTransition = (p: IconProps) => (
  <Icon {...p}>
    <rect x="3.6" y="7" width="9" height="10" rx="0.8" />
    <rect x="11.4" y="7" width="9" height="10" rx="0.8" />
  </Icon>
);

export const IconText = (p: IconProps) => (
  <Icon {...p}>
    <path d="M5.4 6.6V5h13.2v1.6M12 5v14M9.2 19h5.6" />
  </Icon>
);

export const IconGrid = (p: IconProps) => (
  <Icon {...p}>
    <rect x="4.2" y="4.2" width="6.2" height="6.2" />
    <rect x="13.6" y="4.2" width="6.2" height="6.2" />
    <rect x="4.2" y="13.6" width="6.2" height="6.2" />
    <rect x="13.6" y="13.6" width="6.2" height="6.2" />
  </Icon>
);

export const IconFullscreen = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 9.6V4.4h5.2M20 9.6V4.4h-5.2M4 14.4v5.2h5.2M20 14.4v5.2h-5.2" />
  </Icon>
);

export const IconCheck = (p: IconProps) => (
  <Icon {...p}>
    <path d="m5 12.4 4.6 4.6L19.2 6.8" />
  </Icon>
);

export const IconAlert = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 4.2 20.9 19.6H3.1Z" />
    <path d="M12 9.4v4.5M12 16.5v.1" />
  </Icon>
);

export const IconInfo = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="8.2" />
    <path d="M12 11v5.4M12 7.7v.1" />
  </Icon>
);

export const IconArrowLeft = (p: IconProps) => (
  <Icon {...p}>
    <path d="M19 12H5.2M10.2 6.8 5 12l5.2 5.2" />
  </Icon>
);

export const IconArrowRight = (p: IconProps) => (
  <Icon {...p}>
    <path d="M5 12h13.8M13.8 6.8 19 12l-5.2 5.2" />
  </Icon>
);

export const IconArrowUpRight = (p: IconProps) => (
  <Icon {...p}>
    <path d="M7 17 17 7M8.4 7H17v8.6" />
  </Icon>
);

export const IconMore = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="6" cy="12" r="1.15" fill="currentColor" stroke="none" />
    <circle cx="12" cy="12" r="1.15" fill="currentColor" stroke="none" />
    <circle cx="18" cy="12" r="1.15" fill="currentColor" stroke="none" />
  </Icon>
);

export const IconGrip = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="9" cy="7" r="1" fill="currentColor" stroke="none" />
    <circle cx="15" cy="7" r="1" fill="currentColor" stroke="none" />
    <circle cx="9" cy="12" r="1" fill="currentColor" stroke="none" />
    <circle cx="15" cy="12" r="1" fill="currentColor" stroke="none" />
    <circle cx="9" cy="17" r="1" fill="currentColor" stroke="none" />
    <circle cx="15" cy="17" r="1" fill="currentColor" stroke="none" />
  </Icon>
);

export const IconMic = (p: IconProps) => (
  <Icon {...p}>
    <rect x="9" y="3.8" width="6" height="10.4" rx="3" />
    <path d="M5.8 11.4a6.2 6.2 0 0 0 12.4 0M12 17.6v3.2M9 20.8h6" />
  </Icon>
);

export const IconPalette = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="8.2" />
    <path d="M12 3.8a8.2 8.2 0 0 1 0 16.4Z" fill="currentColor" stroke="none" />
  </Icon>
);

export const IconSpeed = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4.4 17.2a8.6 8.6 0 1 1 15.2 0" />
    <path d="m12 13.2 4.4-3.6" />
    <circle cx="12" cy="13.2" r="1" fill="currentColor" stroke="none" />
  </Icon>
);

export const IconLayers = (p: IconProps) => (
  <Icon {...p}>
    <path d="m12 3.8 8.6 4.6L12 13 3.4 8.4Z" />
    <path d="m4.2 12.4 7.8 4.2 7.8-4.2M4.2 16.4 12 20.6l7.8-4.2" />
  </Icon>
);

export const IconKey = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="7.8" cy="8.2" r="3.4" />
    <path d="m10.4 10.8 8 8M15.6 16l2.2-2.2M13.2 13.6l2.2-2.2" />
  </Icon>
);

export const IconDrive = (p: IconProps) => (
  <Icon {...p}>
    <rect x="3.5" y="5" width="17" height="14" rx="1.5" />
    <path d="M3.5 14.4h17" />
    <circle cx="16.4" cy="16.9" r="0.95" fill="currentColor" stroke="none" />
    <path d="M7 16.9h2" />
  </Icon>
);

export const IconClock = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="8.2" />
    <path d="M12 7.4V12l3.1 2" />
  </Icon>
);

export const IconHistory = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4.4 12a7.7 7.7 0 1 0 2.2-5.3" />
    <path d="M4.5 3.9v4.4h4.4" />
    <path d="M12 8.2v4.2l2.8 1.7" />
  </Icon>
);

export const IconAlignLeft = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 6.6h16M4 12h10M4 17.4h13" />
  </Icon>
);

export const IconAlignCenter = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 6.6h16M7 12h10M5.6 17.4h12.8" />
  </Icon>
);

export const IconAlignRight = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 6.6h16M10 12h10M7 17.4h13" />
  </Icon>
);

export const IconRecord = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="5.4" fill="currentColor" stroke="none" />
  </Icon>
);

export const IconWaveform = (p: IconProps) => (
  <Icon {...p}>
    <path d="M3.8 10.2v3.6M7.4 7.8v8.4M11 4.8v14.4M14.6 8.2v7.6M18.2 10.4v3.2M21 11.4v1.2" />
  </Icon>
);

export const IconExternal = (p: IconProps) => (
  <Icon {...p}>
    <path d="M14 4.6h5.4V10M19.4 4.6 12 12" />
    <path d="M18 13.8v5a1.2 1.2 0 0 1-1.2 1.2H5.8a1.2 1.2 0 0 1-1.2-1.2V7.8a1.2 1.2 0 0 1 1.2-1.2h5" />
  </Icon>
);

export const IconRefresh = (p: IconProps) => (
  <Icon {...p}>
    <path d="M19.8 12a7.8 7.8 0 1 1-2.3-5.5" />
    <path d="M20.2 3.9v4.4h-4.4" />
  </Icon>
);

export const IconPanelLeft = (p: IconProps) => (
  <Icon {...p}>
    <rect x="3.5" y="4.5" width="17" height="15" rx="1.2" />
    <path d="M9.6 4.5v15" />
  </Icon>
);

export const IconCrop = (p: IconProps) => (
  <Icon {...p}>
    <path d="M7 3.6v13.3h13.4M3.6 7H17v13.4" />
  </Icon>
);

export const IconDot = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="3.2" fill="currentColor" stroke="none" />
  </Icon>
);

export const IconCursor = (p: IconProps) => (
  <Icon {...p}>
    <path d="M6.2 4.6 18.4 12l-5.6 1.6-2.2 5.4Z" />
  </Icon>
);

export const IconMagnet = (p: IconProps) => (
  <Icon {...p}>
    <path d="M5.8 4.8v8.4a6.2 6.2 0 0 0 12.4 0V4.8M5.8 9.6h4.4M13.8 9.6h4.4" />
  </Icon>
);

export const IconMouse = (p: IconProps) => (
  <Icon {...p}>
    <rect x="8" y="3.8" width="8" height="16.4" rx="4" />
    <path d="M12 7.4v3.2" />
  </Icon>
);

export const IconSplit = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 3.6v16.8" />
    <path d="m7.6 6.4-3.2 5.6 3.2 5.6M16.4 6.4l3.2 5.6-3.2 5.6" />
  </Icon>
);

export const IconFlip = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 4v16" strokeDasharray="2 2" />
    <path d="M8.8 7 4 12l4.8 5ZM15.2 7 20 12l-4.8 5Z" />
  </Icon>
);

export const IconWand = (p: IconProps) => (
  <Icon {...p}>
    <path d="m14.5 4.5 5 5L7.5 21.5 2.5 16.5 14.5 4.5ZM17.5 1.5v3M19 3h-3M4 1.5v3M5.5 3h-3M1.5 7.5h3M3 6v3" />
  </Icon>
);

export const IconEqualizer = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 19v-6M4 9V5M12 19v-4M12 11V5M20 19v-8M20 7V5M2 13h4M10 15h4M18 11h4" />
  </Icon>
);

/** Terminal window with a prompt chevron — local CLI providers. */
export const IconTerminal = (p: IconProps) => (
  <Icon {...p}>
    <rect x="2.5" y="4" width="19" height="16" rx="2.5" />
    <path d="M7 9.5 9.8 12 7 14.5M12.5 15h4.5" />
  </Icon>
);

export const IconArrowUp = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 19V5.2M6.8 10.2 12 5l5.2 5.2" />
  </Icon>
);

export const IconArrowDown = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 5v13.8M6.8 13.8 12 19l5.2-5.2" />
  </Icon>
);

export const IconCopy = (p: IconProps) => (
  <Icon {...p}>
    <rect x="9" y="9" width="11" height="11" rx="1.4" />
    <path d="M15 9V5.4A1.4 1.4 0 0 0 13.6 4H5.4A1.4 1.4 0 0 0 4 5.4v8.2A1.4 1.4 0 0 0 5.4 15H9" />
  </Icon>
);

export const IconUpload = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 15.2V4.4M8.4 8l3.6-3.6L15.6 8" />
    <path d="M4.6 14.2v4a1.2 1.2 0 0 0 1.2 1.2h12.4a1.2 1.2 0 0 0 1.2-1.2v-4" />
  </Icon>
);

export const IconScopes = (p: IconProps) => (
  <Icon {...p}>
    <rect x="3.5" y="4.5" width="17" height="15" rx="1.4" />
    <path d="M6.5 16.5V12M10 16.5V9M13.5 16.5v-5M17 16.5V7.5" />
  </Icon>
);


/**
 * Wordmark: a paper step and a frame corner - a cut mark on a timeline.
 * Drawn rather than lettered so it stays crisp at 16px.
 */
export function MittiMark({ size = 20, ...rest }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      <path d="M4 17.6V6.4l5.4 5.2L14.8 6.4v11.2" />
      <path d="M17 4.4h2.6v2.6M17 19.6h2.6v-2.6" strokeWidth={1.2} opacity={0.55} />
    </svg>
  );
}
