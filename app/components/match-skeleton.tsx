"use client";

export function MatchSkeleton({ phaseLabel }: { phaseLabel: string }) {
  return (
    <section
      aria-busy="true"
      aria-label={phaseLabel}
      className="space-y-5"
    >
      <div className="rounded-[15px] border border-[#CFC6B4] bg-[#F5F2EB] p-6 dark:border-[#35312A] dark:bg-[#1D1C19]">
        <div className="mb-4 text-[14px] font-medium text-[#454036] dark:text-[#DBD1C0]">
          {phaseLabel}
        </div>
        <div className="grid gap-6 lg:grid-cols-[200px_1fr]">
          <div className="h-24 rounded-[3px] bg-[#DBD1C0] dark:bg-[#292621]" />
          <div className="space-y-3">
            <div className="h-5 w-48 rounded-[3px] bg-[#DBD1C0] dark:bg-[#292621]" />
            <div className="h-4 w-full rounded-[3px] bg-[#DBD1C0]/70 dark:bg-[#292621]" />
            <div className="h-4 w-4/5 rounded-[3px] bg-[#DBD1C0]/70 dark:bg-[#292621]" />
          </div>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {[0, 1, 2, 3, 4].map((idx) => (
          <div
            key={idx}
            className="h-28 rounded-[3px] border border-[#CFC6B4] bg-[#F5F2EB] p-4 dark:border-[#35312A] dark:bg-[#1D1C19]"
          >
            <div className="h-3 w-24 rounded-[3px] bg-[#DBD1C0] dark:bg-[#292621]" />
            <div className="mt-4 h-2 w-full rounded-[3px] bg-[#DBD1C0]/70 dark:bg-[#292621]" />
            <div className="mt-3 h-3 w-3/4 rounded-[3px] bg-[#DBD1C0]/50 dark:bg-[#292621]" />
          </div>
        ))}
      </div>
    </section>
  );
}
