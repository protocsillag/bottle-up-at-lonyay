/** How far from the middle of the road cars drive. Narrow streets have parked cars along both
 *  kerbs, and the lanes keep clear of them. */
export const laneOffset = (width: number, oneway: boolean) => (oneway ? 0 : width < 12 ? Math.max(1.2, width / 2 - 3.3) : Math.min(width / 4, 3));
