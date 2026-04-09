import React from 'react';

export default function BuildingCard({ building, active, disabled, onSelect, onHover }) {
  return (
    <button
      type="button"
      onClick={() => onSelect?.(building.id)}
      onMouseEnter={() => onHover?.()}
      className={`build-card ${active ? 'is-active' : ''} ${disabled ? 'is-disabled' : ''}`}
      disabled={disabled}
      title={`${building.name} - $${building.cost.toLocaleString()}`}
    >
      <span className="build-card-name">{building.name}</span>
      <span className="build-card-footprint">{building.footprint[0]}x{building.footprint[1]}</span>
      <span className="build-card-cost">${building.cost.toLocaleString()}</span>
    </button>
  );
}
