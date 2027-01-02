'use client';

// The pictures of a team answer (2027-01-02), under its text: in the admin's
// conversation and in the user's message panel. A tap opens one full size.
export function SupportImages({
  messageId,
  count,
  label,
}: {
  messageId: string;
  count: number | undefined;
  label: string;
}) {
  if (!count) return null;
  return (
    <div className="flex max-w-[88%] flex-col gap-2">
      {Array.from({ length: count }, (_, i) => {
        const src = `/api/support/images/${encodeURIComponent(messageId)}/${i}`;
        return (
          <a key={i} href={src} target="_blank" rel="noopener noreferrer">
            <img
              src={src}
              alt={`${label} ${i + 1}`}
              loading="lazy"
              className="max-h-72 w-auto max-w-full rounded-xl border border-[#ECECF2] bg-white object-contain"
            />
          </a>
        );
      })}
    </div>
  );
}
