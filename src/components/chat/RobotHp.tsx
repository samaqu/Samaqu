import s from "./robot-hp.module.css";

/** Ikon robot tombol chat versi HP: kepala penuh dengan kaca mata lebar, matanya sesekali berkedip. */
export default function RobotHp({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="12" cy="2.7" r="1.6" />
      <rect x="11.3" y="3.6" width="1.4" height="3" />
      <rect x="0.9" y="11" width="2.2" height="5.2" rx="1.1" />
      <rect x="20.9" y="11" width="2.2" height="5.2" rx="1.1" />
      <path fillRule="evenodd" d="M9.5 5.8h5a5.5 5.5 0 0 1 5.5 5.5v4.4a5.5 5.5 0 0 1-5.5 5.5h-5A5.5 5.5 0 0 1 4 15.7v-4.4a5.5 5.5 0 0 1 5.5-5.5Zm.2 3.7a3.7 3.7 0 0 0 0 7.4h4.6a3.7 3.7 0 0 0 0-7.4Z" />
      <g className={s.mata}>
        <rect x="8.5" y="11.4" width="2" height="3.6" rx="1" />
        <rect x="13.5" y="11.4" width="2" height="3.6" rx="1" />
      </g>
    </svg>
  );
}
