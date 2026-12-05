import React from 'react';

interface StudioSliderProps {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  formatValue?: (v: number) => string;
  onChange: (val: number) => void;
}

export const StudioSlider: React.FC<StudioSliderProps> = ({
  id,
  label,
  value,
  min,
  max,
  step = 1,
  unit = '',
  formatValue,
  onChange,
}) => {
  const display = formatValue ? formatValue(value) : `${value}${unit}`;

  return (
    <div className="field-group">
      <div className="field-row">
        <label htmlFor={id} className="field-label">
          {label}
        </label>
        <span className="mono-value">{display}</span>
      </div>
      <input
        id={id}
        type="range"
        className="studio-slider"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-valuetext={display}
        style={
          {
            '--attr-min': min,
            '--attr-max': max,
            '--control-value': value,
          } as React.CSSProperties
        }
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </div>
  );
};
