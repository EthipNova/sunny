import { useState, type KeyboardEvent } from "react";
import {
  CHEF_ITEMS_UNAVAILABLE_TEXT,
  CHEF_NO_ITEMS_TEXT,
  type ChefOrderItem,
} from "../utils/chefDisplay";

interface ExpandableNoteProps {
  label: string;
  text: string;
}

function ExpandableNoteBlock({ label, text }: ExpandableNoteProps) {
  const [expanded, setExpanded] = useState(false);

  const toggle = () => setExpanded((prev) => !prev);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      toggle();
    }
  };

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={toggle}
      onKeyDown={onKeyDown}
      title={expanded ? "Tap to collapse" : "Tap to expand"}
      className="cursor-pointer rounded border border-amber-200 bg-amber-50 px-2 py-1 text-left text-xs text-amber-950 transition hover:bg-amber-100/70"
    >
      <span className="block text-[10px] font-bold uppercase tracking-wide text-amber-800">
        {label}
      </span>
      <span className={expanded ? "block whitespace-pre-wrap break-words" : "line-clamp-2 break-words"}>
        {text}
      </span>
    </div>
  );
}

export interface ChefTicketCardProps {
  orderNumber: string;
  badgeText: string;
  badgeVariant: "live" | "neutral";
  locationText: string;
  timeText: string;
  elapsedText?: string;
  isLate?: boolean;
  items: ChefOrderItem[];
  itemsLoaded: boolean;
  orderNote?: string | null;
  className?: string;
}

export default function ChefTicketCard({
  orderNumber,
  badgeText,
  badgeVariant,
  locationText,
  timeText,
  elapsedText,
  isLate = false,
  items,
  itemsLoaded,
  orderNote,
  className = "",
}: ChefTicketCardProps) {
  const trimmedOrderNote = orderNote?.trim() ?? "";

  return (
    <article
      className={`flex flex-col overflow-hidden rounded-xl border bg-white p-2.5 text-zinc-900 shadow-sm border-l-4 ${
        isLate
          ? "border-red-300 border-l-red-500 ring-1 ring-red-300/70"
          : "border-zinc-200 border-l-[#FFC42E]"
      } ${className}`}
    >
      {/* Header Row */}
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-sm font-bold text-zinc-900">
          {orderNumber}
        </span>
        <span
          className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide border ${
            badgeVariant === "live"
              ? "border-amber-300 bg-amber-100 text-amber-900"
              : "border-zinc-200 bg-zinc-100 text-zinc-700 font-semibold normal-case"
          }`}
        >
          {badgeText}
        </span>
      </div>

      {/* Second Row: Table/Type + Time/Elapsed */}
      <div className="mt-1 flex items-center justify-between gap-2 text-xs">
        <span className="min-w-0 truncate font-bold text-zinc-800">
          {locationText}
        </span>
        <div className="flex shrink-0 items-center gap-1.5">
          <span className="text-[11px] text-zinc-500">{timeText}</span>
          {elapsedText && (
            <span
              className={`font-mono text-[11px] font-bold ${
                isLate ? "text-red-600" : "text-zinc-700"
              }`}
            >
              {elapsedText}
            </span>
          )}
          {isLate && (
            <span className="rounded bg-red-100 px-1 py-0.5 text-[9px] font-extrabold uppercase tracking-wider text-red-700">
              LATE
            </span>
          )}
        </div>
      </div>

      {/* Thin Divider */}
      <div className="my-1.5 border-t border-zinc-200" />

      {/* Scrollable Items + Notes Area (no action buttons) */}
      <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-0.5">
        {!itemsLoaded ? (
          <p className="text-[13px] italic text-amber-700">
            {CHEF_ITEMS_UNAVAILABLE_TEXT}
          </p>
        ) : items.length === 0 ? (
          <p className="text-[13px] italic text-zinc-500">
            {CHEF_NO_ITEMS_TEXT}
          </p>
        ) : (
          <div className="space-y-1">
            {items.map((item) => {
              const special = item.special_instructions?.trim() ?? "";
              return (
                <div key={item.id} className="space-y-1">
                  <div className="text-[13px] font-semibold leading-snug text-zinc-900">
                    <span className="font-bold text-amber-700">{item.quantity} x </span>
                    <span className="break-words">{item.item_name}</span>
                  </div>
                  {special && (
                    <ExpandableNoteBlock
                      label="SPECIAL INSTRUCTIONS"
                      text={special}
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}

        {trimmedOrderNote && (
          <ExpandableNoteBlock label="ORDER NOTE" text={trimmedOrderNote} />
        )}
      </div>
    </article>
  );
}
