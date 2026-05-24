import React, { memo, useRef } from 'react';

function BuildingCard({ building, active, disabled, onSelect, onHover }) {
  const rippleRef = useRef(null);

  const handleClick = (event) => {
    const btn = event.currentTarget;
    const rect = btn.getBoundingClientRect();
    const size = Math.max(rect.width, rect.height);
    const x = event.clientX - rect.left - size / 2;
    const y = event.clientY - rect.top - size / 2;

    if (rippleRef.current) {
      rippleRef.current.style.width = `${size}px`;
      rippleRef.current.style.height = `${size}px`;
      rippleRef.current.style.left = `${x}px`;
      rippleRef.current.style.top = `${y}px`;
      rippleRef.current.classList.remove('run');
      // Force reflow to restart animation.
      // eslint-disable-next-line no-unused-expressions
      rippleRef.current.offsetWidth;
      rippleRef.current.classList.add('run');
    }

    onSelect?.(building.id);
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      onMouseEnter={() => onHover?.()}
      className={`build-card ${active ? 'is-active' : ''} ${disabled ? 'is-disabled' : ''}`}
      disabled={disabled}
      title={`${building.name} - $${building.cost.toLocaleString()}`}
      style={{ '--asset-color': building.color || '#60a5fa' }}
    >
      <span ref={rippleRef} className="build-card-ripple" aria-hidden="true" />
      <span className="build-card-name">{building.name}</span>
      <span className="build-card-footprint">{building.footprint[0]}x{building.footprint[1]}</span>
      <span className="build-card-cost">${building.cost.toLocaleString()}</span>
    </button>
  );
}

export default memo(BuildingCard);
