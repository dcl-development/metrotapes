import styled from 'styled-components'

const Mark = styled.a`
  position: fixed;
  left: max(0.75rem, env(safe-area-inset-left, 0px));
  bottom: max(0.75rem, env(safe-area-inset-bottom, 0px));
  z-index: 90;
  display: flex;
  flex-shrink: 0;
  align-items: center;
  opacity: 0.7;
  transition: opacity 0.15s ease;
  pointer-events: auto;

  &:hover,
  &:focus-visible {
    opacity: 1;
  }

  &:focus-visible {
    outline: 2px solid rgba(255, 255, 255, 0.9);
    outline-offset: 3px;
  }

  img {
    display: block;
    width: 70px;
    height: auto;
    /* Recolor the PNG to ~#8a8a8a so type reads on light tile and dark track */
    filter: brightness(0) saturate(100%) invert(54%) sepia(0%) saturate(0%) hue-rotate(0deg)
      brightness(96%) contrast(92%)
      drop-shadow(0 0 0.6px rgba(0, 0, 0, 0.4))
      drop-shadow(0 0 0.6px rgba(255, 255, 255, 0.28));
  }
`

export default function DclDevMark() {
  return (
    <Mark
      className="footer-mark"
      href="https://dcldev.com"
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Site by DCL Dev"
    >
      <img src="/by-dcldev.png" alt="" width={70} height={50} loading="lazy" />
    </Mark>
  )
}