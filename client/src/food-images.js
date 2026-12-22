export const BIRYANI_IMAGE='https://images.unsplash.com/photo-1589302168068-964664d93dc0?auto=format&fit=crop&w=1200&q=85';

export const FOOD_FALLBACK_IMAGE='data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 800 520%22%3E%3Cdefs%3E%3ClinearGradient id=%22a%22 x2=%220%22 y2=%221%22%3E%3Cstop stop-color=%22%23f5d2ad%22/%3E%3Cstop offset=%221%22 stop-color=%22%23d98950%22/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect width=%22800%22 height=%22520%22 fill=%22url(%23a)%22/%3E%3Ccircle cx=%22400%22 cy=%22260%22 r=%22158%22 fill=%22%23fff8ed%22/%3E%3Ccircle cx=%22400%22 cy=%22260%22 r=%22128%22 fill=%22%23dc8c38%22/%3E%3Cpath d=%22M312 236q42-62 91 0t91 0M322 286q48-58 96 0t90 0%22 fill=%22none%22 stroke=%22%23fff0bc%22 stroke-width=%2222%22 stroke-linecap=%22round%22/%3E%3Ccircle cx=%22355%22 cy=%22202%22 r=%2211%22 fill=%22%237f9a43%22/%3E%3Ccircle cx=%22449%22 cy=%22320%22 r=%2210%22 fill=%22%237f9a43%22/%3E%3C/svg%3E';

export const imageForOffer=offer=>offer?.id==='biryani'?BIRYANI_IMAGE:offer?.image||BIRYANI_IMAGE;

export const fallbackFoodImage=event=>{
  event.currentTarget.onerror=null;
  event.currentTarget.src=FOOD_FALLBACK_IMAGE;
};
