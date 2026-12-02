import { useEffect, useState } from 'react';
import { AccessibilityInfo, useWindowDimensions } from 'react-native';
import { M3_COLORS, M3_ELEVATION, M3_RADIUS, M3_SPACING, M3_THEME, M3_TYPOGRAPHY } from '@tutoring/shared';

export { M3_COLORS, M3_ELEVATION, M3_RADIUS, M3_SPACING, M3_THEME, M3_TYPOGRAPHY };

export function useResponsiveLayout() {
  const { width, height, fontScale } = useWindowDimensions();
  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((val) => {
        if (mounted) setReduceMotion(Boolean(val));
      })
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener?.('reduceMotionChanged', (val) => {
      setReduceMotion(Boolean(val));
    });
    return () => {
      mounted = false;
      sub?.remove?.();
    };
  }, []);

  const isTablet = width >= 768;
  const isLandscape = width > height;
  const columns = isTablet ? 2 : 1;
  const useNavRail = isTablet;

  return {
    width,
    height,
    fontScale,
    isPhone: !isTablet,
    isTablet,
    isLandscape,
    columns,
    useNavRail,
    reduceMotion,
  };
}
