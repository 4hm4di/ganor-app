// Who can find an event. Plain module so both server and client components can read it.
export type Visibility = "public" | "private"

export const VISIBILITY = {
  public: { icon: "globe", label: "Public", line: "Listed on Ganor Find events and in search, and shareable by link." },
  private: { icon: "lock", label: "Private", line: "Not listed on Find events or in search. Only people you send the link to can open it." },
} as const
