/**
 * Master switch for the day/night cycle. Off, the clock stays at DAYLIGHT_HOUR and ignores every
 * request to move it, including saved games, missions and `?time=`. On, the clock starts at golden
 * hour and runs through sunset and night. `?daynight` turns it on for one session.
 */
export const DAY_NIGHT_CYCLE = false;

/** 4 PM: the sun stands about 50 degrees high, so light reaches into streets and shadows stay readable. */
export const DAYLIGHT_HOUR = 16;

export function dayNightEnabled(params?: URLSearchParams) {
  return params?.has?.('daynight') ? params.get('daynight') !== '0' : DAY_NIGHT_CYCLE;
}

export const DAY_NIGHT = dayNightEnabled(typeof location === 'undefined' ? undefined : new URLSearchParams(location.search));
