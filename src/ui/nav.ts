// Which screens this person has (8 Dec 2026). A card or a detail only offers to open a screen
// the person can open: the owner, for one, has no Feed or Water screen.
let open = new Set<string>();
export const setScreens = (tabs: string[]) => { open = new Set(tabs); };
export const canOpen = (tab: string) => open.has(tab);
