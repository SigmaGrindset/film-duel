import { handleSchedule } from "@vercel/schedules";
import { daily } from "@/server/refresh";

// The first run after a long break asks TMDB for several hundred things.
export const maxDuration = 300;

// No login check: on Vercel only the schedule can call this route, and handleSchedule answers 400 without the scheduler's headers.
export const POST = handleSchedule(() => daily());
