'use client';

import React, { createContext, useContext } from 'react';

interface TimeZoneContextValue {
  viewerTz: string;
  setViewerTz: (tz: string) => void;
}

export const TimeZoneContext = createContext<TimeZoneContextValue>({
  viewerTz: 'America/Toronto',
  setViewerTz: () => {},
});

export function useViewerTimeZone(): TimeZoneContextValue {
  return useContext(TimeZoneContext);
}
