interface BrandLogoProps {
  size?: number;
  className?: string;
}

export default function BrandLogo({ size = 32, className }: BrandLogoProps) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      focusable="false"
      height={size}
      viewBox="0 0 1024 1024"
      width={size}
    >
      <rect x="32" y="32" width="960" height="960" rx="224" fill="#8B9A7D" />
      <g
        fill="none"
        stroke="#F7F5F2"
        strokeWidth="112"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M296 304H728L592 456" />
        <path d="M432 568L296 720H728" />
      </g>
      <circle cx="512" cy="512" r="48" fill="#F7F5F2" />
    </svg>
  );
}
