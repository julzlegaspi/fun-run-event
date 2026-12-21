import Image from "next/image";

import type { RunEvent } from "@/lib/events";

// The event's own photo across the page; edge to edge on small screens.
export function EventPhoto({ photo }: { photo: RunEvent["image"] }) {
  return (
    <div className="relative -mx-4 aspect-[3/2] overflow-hidden sm:mx-0 sm:rounded-xl md:aspect-[5/2]">
      <Image
        src={photo.src}
        alt={photo.alt}
        fill
        preload
        sizes="(min-width: 1280px) 1280px, 100vw"
        className="object-cover"
      />
    </div>
  );
}
