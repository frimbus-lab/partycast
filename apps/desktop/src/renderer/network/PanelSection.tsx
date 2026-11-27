// A titled list of facts: the unit the network panel is made of.

/** A fact: its label, its value, and a class for the value (`origin` is masked in screenshots). */
export type Row = readonly [label: string, value: string | number, className?: string];

/** A titled list of facts: the unit the panel is made of. */
export function PanelSection({ title, rows }: { title: string; rows: readonly Row[] }) {
  return (
    <section className="network-panel__section">
      <h3 className="section-title">{title}</h3>
      <dl className="network-panel__facts">
        {rows.map(([label, value, className]) => (
          <div key={label} className="network-panel__fact">
            <dt>{label}</dt>
            <dd className={className}>{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
