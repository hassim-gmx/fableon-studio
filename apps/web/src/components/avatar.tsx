import { avatarColor, initials } from "../lib/format";

export function Avatar({ id, name, title }: { id: string; name: string; title?: string }) {
  return (
    <span
      className="av"
      style={{ background: avatarColor(id) }}
      title={title ?? name}
      aria-label={name}
    >
      {initials(name)}
    </span>
  );
}

export function AvatarStack({
  people,
  max = 5,
}: {
  people: { id: string; displayName: string }[];
  max?: number;
}) {
  const shown = people.slice(0, max);
  const extra = people.length - shown.length;
  return (
    <span className="avs">
      {shown.map((p) => (
        <Avatar key={p.id} id={p.id} name={p.displayName} />
      ))}
      {extra > 0 ? (
        <span className="av" style={{ background: "var(--ink-2)" }} title={`${extra} more`}>
          +{extra}
        </span>
      ) : null}
    </span>
  );
}
