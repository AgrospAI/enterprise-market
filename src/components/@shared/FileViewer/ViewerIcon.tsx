export default function ViewerIcon({
  name
}: {
  name:
    | 'download'
    | 'external'
    | 'copy'
    | 'check'
    | 'tree'
    | 'code'
    | 'back'
    | 'close'
}) {
  const paths = {
    close: 'm6 6 12 12M6 18 18 6',
    back: 'M20 12H4m7-7-7 7 7 7',
    download: 'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',
    external: 'M14 3h7v7m0-7L10 14M10 3H3v18h18v-7',
    copy: 'M9 9h12v12H9zM15 9V3H3v12h6',
    check: 'm4 12 5 5L20 6',
    tree: 'M5 3v14h5M5 7h5m0-3h10v6H10zm0 10h10v6H10z',
    code: 'm8 6-6 6 6 6m8-12 6 6-6 6M14 3l-4 18'
  }
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  )
}
