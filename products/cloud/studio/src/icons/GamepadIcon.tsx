export function GamepadIcon({ size }: { size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <path
        fillRule="evenodd"
        d="M8 5h8c2.7 0 4.5 1.7 5.1 4.3l1.4 6c.7 3-2.4 5-4.6 2.9l-2.7-2.7H8.8l-2.7 2.7c-2.2 2.1-5.3.1-4.6-2.9l1.4-6C3.5 6.7 5.3 5 8 5Zm-1 3h2v2h2v2H9v2H7v-2H5v-2h2V8Zm13 1a1.25 1.25 0 1 1-2.5 0A1.25 1.25 0 0 1 20 9Zm-3 3a1.25 1.25 0 1 1-2.5 0 1.25 1.25 0 0 1 2.5 0Z"
      />
    </svg>
  );
}
