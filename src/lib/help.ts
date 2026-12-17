// The app's help, in one place: the tips that point at real buttons, the
// how-to steps and the questions for each role, and the search over all of it.
// The tips, the Help panel, Search and the user guide read from here, so they
// stay in step. Plain words: one short line per tip, in the order people work.
import type { Dashboard, Role } from './types';

/** Who a piece of help is for. 'van' is the sales point role on the mobile van. */
export type Who = Role | 'van';

/**
 * A tip points at an element tagged data-tip="<target>" on the screen named by
 * `tab` ('*' for any screen), and only shows once that element is on screen.
 */
export interface Tip { id: string; tab: string; target: string; title: string; text: string }

export const TIPS: Record<Who, Tip[]> = {
  pos: [
    { id: 'pos.next', tab: 'today', target: 'next', title: 'Start here', text: 'The big button is the one thing to do now.' },
    { id: 'pos.steps', tab: 'today', target: 'steps', title: 'Your day, in order', text: 'Work down this list. Each step turns green when it is done.' },
    { id: 'pos.sale', tab: 'today', target: 'tile:Record sale', title: 'Record every sale', text: 'Cash, M-Pesa, Paybill or credit, as it happens.' },
    { id: 'pos.close', tab: 'today', target: 'step:Close the day', title: 'Close the day', text: 'At closing time, count the eggs left and the cash.' },
    { id: 'pos.week', tab: 'today', target: 'week', title: 'Your week', text: 'Each tick is a day with every step entered.' },
    { id: 'pos.dial', tab: '*', target: 'fab', title: 'Your main jobs', text: 'Tap + Record for your main jobs, most used nearest your thumb.' },
    { id: 'pos.help', tab: '*', target: 'help', title: 'Help is here', text: 'Steps for each job and answers to common questions.' },
  ],
  van: [
    { id: 'van.next', tab: 'today', target: 'next', title: 'Start here', text: 'The big button is the one thing to do now.' },
    { id: 'van.steps', tab: 'today', target: 'steps', title: 'Your day on the van', text: 'Work down this list. Each step turns green when it is done.' },
    { id: 'van.load', tab: 'today', target: 'tile:Eggs loaded', title: 'Count your load', text: 'Count what was loaded before you leave the farm.' },
    { id: 'van.deliver', tab: 'today', target: 'tile:Deliver eggs', title: 'Deliver at each stop', text: 'Record what you leave. The outlet confirms it.' },
    { id: 'van.week', tab: 'today', target: 'week', title: 'Your week', text: 'Each tick is a day with every step entered.' },
    { id: 'van.dial', tab: '*', target: 'fab', title: 'Your main jobs', text: 'Tap + Record for your main jobs, most used nearest your thumb.' },
    { id: 'van.help', tab: '*', target: 'help', title: 'Help is here', text: 'Steps for each job and answers to common questions.' },
  ],
  clerk: [
    { id: 'clerk.next', tab: 'home', target: 'next', title: 'Start here', text: 'The big button is the one thing to do now.' },
    { id: 'clerk.steps', tab: 'home', target: 'steps', title: 'Your farm day, in order', text: 'Work down this list. Each step turns green when it is done.' },
    { id: 'clerk.eggs', tab: 'home', target: 'tile:Egg collection', title: 'Collect and grade', text: 'Normal, cracked, jumbo and damaged, house by house.' },
    { id: 'clerk.counter', tab: 'home', target: 'tile:Record sale', title: 'You run the farm counter', text: 'Record sales, then count at closing, as at an outlet.' },
    { id: 'clerk.meter', tab: 'home', target: 'tile:Water meter', title: 'Read the water meters', text: 'Copy each meter as shown, in m³. The app works out litres.' },
    { id: 'clerk.dial', tab: '*', target: 'fab', title: 'Your main jobs', text: 'Tap + Record for your main jobs, most used nearest your thumb.' },
    { id: 'clerk.help', tab: '*', target: 'help', title: 'Help is here', text: 'Steps for each job and answers to common questions.' },
  ],
  store: [
    { id: 'store.next', tab: 'store', target: 'next', title: 'Start here', text: 'The big button is the one thing to do now.' },
    { id: 'store.in', tab: 'store', target: 'tile:Feed received', title: 'Deliveries first', text: 'Count the bags as they come off the lorry.' },
    { id: 'store.issue2', tab: 'store', target: 'tile:Issue feed', title: 'Feed to the production clerk', text: 'No house to choose. The production clerk confirms it.' },
    { id: 'store.mill', tab: 'store', target: 'tile:Feed milled', title: 'After each mixing', text: 'Enter the tonnes. The recipe works out the rest.' },
    { id: 'store.millcard', tab: 'mill', target: 'mill', title: 'What you can mill', text: 'Tonnes the store can make now, and what runs out first.' },
    { id: 'store.dial', tab: '*', target: 'fab', title: 'Your main jobs', text: 'Tap + Record for your main jobs, most used nearest your thumb.' },
    { id: 'store.help', tab: '*', target: 'help', title: 'Help is here', text: 'Steps for each job and answers to common questions.' },
  ],
  manager: [
    { id: 'manager.gaps', tab: 'alerts', target: 'gaps', title: 'Days not entered', text: 'Fill each one from the paper book, or mark it closed.' },
    { id: 'manager.ranking', tab: 'alerts', target: 'ranking', title: 'Who completed their day', text: 'Each person, best first. Nothing is sent to them from here.' },
    { id: 'manager.ov', tab: 'alerts', target: 'tab:ov', title: 'The whole business today', text: 'Eggs, sales and every outlet on one screen.' },
    { id: 'manager.report', tab: 'alerts', target: 'tab:report', title: 'Weekly farm report', text: 'What needs attention this week, and who should act.' },
    { id: 'manager.screens', tab: 'alerts', target: 'tab:pclerk', title: 'Fill in for the clerks', text: 'Their own screens, with a date on every form.' },
    { id: 'manager.changes', tab: 'alerts', target: 'changes', title: 'Every change you make', text: 'Listed here and seen by the owner, with your reason.' },
    { id: 'manager.search', tab: '*', target: 'search', title: 'Search', text: 'Find any screen, form or answer by typing a word.' },
  ],
  owner: [
    { id: 'owner.today', tab: 'ov', target: 'today', title: 'Today at a glance', text: 'Eggs, lay rate, sales and funds, live.' },
    { id: 'owner.report', tab: 'ov', target: 'tab:report', title: 'Weekly farm report', text: 'Findings, flock performance and recommended actions.' },
    { id: 'owner.activity', tab: 'ov', target: 'tab:activity', title: 'Every record', text: 'Who entered what, and when. Nothing is ever changed.' },
    { id: 'owner.settings', tab: 'ov', target: 'tab:settings', title: 'Settings', text: 'Staff, prices, cash limits and the monthly workbooks.' },
    { id: 'owner.findings', tab: 'report', target: 'findings', title: 'Start here each week', text: 'What needs attention, with who should act.' },
    { id: 'owner.search', tab: '*', target: 'search', title: 'Search', text: 'Find any screen, form or answer by typing a word.' },
    { id: 'owner.help', tab: '*', target: 'help', title: 'Help is here', text: 'Steps for each job and answers to common questions.' },
  ],
};

/** A job, in the order people do it: short steps, and an action that opens the right form or screen. */
export interface Task { title: string; steps: string[]; action?: string; keywords?: string }

export const TASKS: Record<Who, Task[]> = {
  pos: [
    { title: 'Eggs arrived', steps: ['When eggs arrive, open the delivery.', 'Count what came, and any damaged on the way.', 'Save. The difference stays on record.'], action: 'receive', keywords: 'arrive delivery stock in' },
    { title: 'Record a sale', steps: ['Enter the trays and pieces sold.', 'Split the money: cash, Till, Paybill or credit.', 'Credit needs the customer\'s name.'], action: 'sale', keywords: 'sell customer money mpesa till paybill credit' },
    { title: 'Credit paid back', steps: ['Choose the customer.', 'Enter the amount and how they paid.', 'Their oldest credit sales are cleared first.'], action: 'credit_paid', keywords: 'debt owe pay back' },
    { title: 'Damaged eggs', steps: ['Enter the broken or spoilt eggs and why.'], action: 'damaged', keywords: 'broken spoilt breakage loss' },
    { title: 'Close the day', steps: ['Count the eggs left.', 'Count the cash in the drawer.', 'Bank the cash or move it to Paybill.', 'This is the one count of the day. Tomorrow starts from it.'], action: 'count_close', keywords: 'closing evening end cash opening morning count' },
  ],
  van: [
    { title: 'Count your load', steps: ['At the farm, open the load waiting for you.', 'Count what was loaded and any damaged.'], action: 'receive', keywords: 'load morning farm' },
    { title: 'Deliver eggs', steps: ['At each stop, choose the farm or the outlet.', 'Enter the eggs you leave. They confirm on arrival.'], action: 'dispatch', keywords: 'drop deliver outlet' },
    { title: 'Record a sale', steps: ['Enter what you sold and how you were paid.'], action: 'sale', keywords: 'sell customer money' },
    { title: 'End the day empty', steps: ['Drop what is left at the farm or the nearest outlet.', 'The van keeps no eggs overnight.'], action: 'leftover', keywords: 'left over empty evening' },
    { title: 'Bank or send the cash', steps: ['Record the money moved, with any charges.'], action: 'move', keywords: 'bank mpesa money cash' },
  ],
  clerk: [
    { title: 'Read the water tank', steps: ['First thing in the morning, read the tank level.', 'Record a new reading after every refill.'], action: 'tank', keywords: 'water level morning' },
    { title: 'Confirm what the store issued', steps: ['When feed or medicine from the store reaches you, open it.', 'Enter what actually arrived. Say what happened if less.'], action: 'confirm', keywords: 'feed medicine store arrived' },
    { title: 'Read the water meters', steps: ['Each house has its own meter. Enter the figure as shown on it, in m³ (cubic metres).', 'The app works out the litres drunk since the last reading (1 m³ is 1,000 litres).', 'The first reading of a meter starts it.'], action: 'water', keywords: 'litres drink meter cubic m3' },
    { title: 'Collect and grade the eggs', steps: ['Choose the house.', 'Enter normal, cracked, jumbo and damaged.', 'Or use the Daily house sheet for every house at once.'], action: 'collect', keywords: 'eggs collection grade' },
    { title: 'Feed eaten', steps: ['Choose bags or kilograms.', 'Enter what the birds in each house ate today.', 'The app shows grams a bird and the feed you have left.'], action: 'feed_eaten', keywords: 'feed eaten ate consumption' },
    { title: 'Record deaths', steps: ['Choose the house.', 'Enter the birds that died against each cause, all in one entry.'], action: 'mortality', keywords: 'dead died mortality birds' },
    { title: 'Medicine for the houses', steps: ['Confirm the medicine the store issued you.', 'Record what you gave each house, and what for.', 'Count what you have now and then.'], action: 'med_give', keywords: 'medicine vaccine give treat' },
    { title: 'Sell at the farm counter', steps: ['Enter the trays and pieces sold.', 'Split the money: cash, Till, Paybill or credit.', 'Credit needs the customer\'s name.'], action: 'sale', keywords: 'sell customer money counter' },
    { title: 'Send eggs out', steps: ['Enter the eggs for each place: the outlets and the van, all in one entry.', 'Each place confirms the count on arrival.'], action: 'dispatch', keywords: 'issue send transfer outlet' },
    { title: 'Close the farm counter', steps: ['Count the eggs left at the counter.', 'Count the cash in the drawer.', 'Bank the cash or move it to Paybill.', 'This is the one count of the day. Tomorrow starts from it.'], action: 'count_close', keywords: 'closing evening end cash counter opening morning count' },
    { title: 'New hens or a new house', steps: ['Open Flock health, Houses and flocks.', 'New flock: house, breed, hens, age and date.', 'Add house first for a new building.'], action: 'flock', keywords: 'flock breed placement expansion' },
  ],
  store: [
    { title: 'Record a delivery', steps: ['Count the bags as they arrive, with the kg on each bag.', 'Bags of another size go on the next line.', 'Note the supplier. Payment is for the farm manager.'], action: 'feed_in', keywords: 'received delivery supplier bags' },
    { title: 'Count the feed store', steps: ['Whenever you count: the full bags of each size, with the kg on the bag.', 'Weigh any loose feed.', 'The difference from the book is recorded and the farm manager sees it.'], action: 'feed_count', keywords: 'stock take remaining left count' },
    { title: 'Issue feed to the production clerk', steps: ['Enter the bags. There is no house to choose: the production clerk feeds the houses.', 'The production clerk confirms what arrived.'], action: 'feed_issue', keywords: 'feeding house bags production clerk' },
    { title: 'Record a milling', steps: ['After mixing, enter the tonnes.', 'The recipe takes each raw material out of the store.', 'The feed goes into the feed store in bags.'], action: 'mill', keywords: 'mill mix tonnes recipe' },
    { title: 'Raw material received', steps: ['Choose the material and enter the bags or kg.'], action: 'raw_in', keywords: 'maize soybean bran limestone' },
    { title: 'Count the raw materials', steps: ['Every raw material on one form: full bags and loose kg.', 'Leave one empty if you did not count it.', 'The app records the difference from its book.'], action: 'raw_count', keywords: 'stock take count' },
    { title: 'Medicine and supplies', steps: ['Record what came in.', 'Issue medicine to the production clerk, who gives it to the houses.', 'Issue supplies for a purpose.'], action: 'med_issue', keywords: 'vaccine medicine trays supplies' },
  ],
  manager: [
    { title: 'Check Alerts', steps: ['Start on Alerts: days with gaps, deliveries on the way and store issues waiting.'], action: 'go:alerts', keywords: 'morning start' },
    { title: 'Correct a mistake', steps: ['Alerts, Mistakes reported, Correct. Or find any record, any day, tap it, then Correct: store records too.', 'Enter the right figures, or Remove it, with the reason.', 'The wrong record stays in the history; the owner sees each change.'], action: 'go:alerts', keywords: 'correct mistake wrong error fix typo store feed issue' },
    { title: 'A count is off because of old records', steps: ['When records from before the app were never entered, the book is wrong, not the count.', 'Tap the count, then Correct, keep the figures, and choose Stock from before the app.', 'It becomes the starting stock, not a variance.'], action: 'go:alerts', keywords: 'variance starting stock opening book wrong difference' },
    { title: 'Fill in for a clerk', steps: ['Open Production clerk or Store: the same forms they use.', 'Each form has a date, so you can enter any day up to 62 days back.'], action: 'go:pclerk', keywords: 'clerk store inventory production fill in enter for' },
    { title: 'Fill a missed day', steps: ['Open Days with gaps and choose Fill in.', 'Enter it from the paper book, up to 62 days back.', 'Or mark an outlet closed for that day.'], action: 'go:alerts', keywords: 'gap missing earlier day' },
    { title: 'Record an expense or move money', steps: ['Expenses and banking are under Money.'], action: 'expense', keywords: 'expense money bank pay' },
    { title: 'Add a member of staff', steps: ['Settings, Staff, Add staff.', 'They sign in with 0000 once and choose a password.'], action: 'staff', keywords: 'user account staff new' },
    { title: 'Change the feed recipe', steps: ['Feed mill, Change the recipe.', 'It must add up to 1,000 kg a tonne.'], action: 'recipe', keywords: 'recipe mill feed formula' },
    { title: 'Place a new flock', steps: ['Houses and flocks, New flock.', 'The flock already in the house is closed with its records.'], action: 'flock', keywords: 'flock hens breed' },
    { title: 'Download a monthly workbook', steps: ['Settings or Report, Monthly workbooks, Download.'], action: 'go:settings', keywords: 'excel workbook month' },
  ],
  owner: [
    { title: 'See today', steps: ['Overview shows eggs, lay rate, sales and funds, live.'], action: 'go:ov', keywords: 'today overview' },
    { title: 'Read the weekly report', steps: ['Report: findings first, then flock performance and actions.'], action: 'go:report', keywords: 'week report findings' },
    { title: 'Check a figure', steps: ['Activity: pick the location. Each record shows who entered it and when.'], action: 'go:activity', keywords: 'record check who' },
    { title: 'Add or remove staff', steps: ['Settings, Staff. Add staff, or Manage then Edit to disable an account.'], action: 'staff', keywords: 'user account staff' },
    { title: 'Download a monthly workbook', steps: ['Settings or Report, Monthly workbooks, Download.'], action: 'go:settings', keywords: 'excel workbook month' },
    { title: 'Add a recovery email', steps: ['Settings, My account, Recovery email.', 'A code is sent to confirm it.'], action: 'go:settings', keywords: 'password forgot email reset' },
  ],
};

export interface Faq { q: string; a: string }
const COMMON: Faq[] = [
  { q: 'I forgot my password.', a: 'The owner and farm manager can use Forgot password on the sign-in screen. Everyone else: ask the owner or farm manager to reset it.' },
  { q: 'There is no connection.', a: 'Staff entries are kept on the phone and sent once the connection is back. The bar at the top shows how many wait. The owner and farm manager need a connection to save.' },
  { q: 'A count shows Gaps.', a: 'Some days since the count before have no sales or egg collection entered. Tap the (i) to see which days. Enter them, or mark the day closed, and the next count can match.' },
  { q: 'I entered something wrong.', a: 'Records cannot be changed or deleted. Tell the farm manager the same day so it can be accounted for.' },
  { q: 'I want every question on one page.', a: 'Under My account, Forms, choose All on one page. One at a time switches it back.' },
  { q: 'A button I expect is missing.', a: 'Your role does not include it. Each person only sees what their job needs.' },
];
export const FAQS: Record<Who, Faq[]> = {
  pos: [
    { q: 'I entered a wrong figure.', a: 'Find it in your records, tap it, then Report a mistake. Say what is right. The farm manager corrects it.' },
    { q: 'A customer will pay later.', a: 'Put the amount under Credit (pays later) with the customer\'s name. When they pay, use Credit paid.' },
    { q: 'The sale will not save.', a: 'Cash, Till, Paybill and credit must add up to the amount due.' },
    { q: 'A delivery is not showing.', a: 'The sender has not recorded it yet. Ask them to, then refresh.' },
    { q: 'Why does the count not show what I should have?', a: 'So the count is honest. Enter what you see. The app shows any difference after you save.' },
    { q: 'My closing count does not match.', a: 'Count again. If it is still different, save the real count. The difference is recorded.' },
    { q: 'Why is there no opening count?', a: 'You count once a day, at closing. The next day starts from that count.' },
    { q: 'We are not opening today.', a: 'On the Daily stock sheet choose Closed all day. Sundays are already a closing day.' },
    ...COMMON,
  ],
  van: [
    { q: 'I entered a wrong figure.', a: 'Find it in your records, tap it, then Report a mistake. Say what is right. The farm manager corrects it.' },
    { q: 'Why no opening or closing count?', a: 'The van keeps no stock overnight. The app works out what is on board from loads, deliveries and sales.' },
    { q: 'A reminder says eggs are on the van.', a: 'Drop them at the farm or an outlet and record it.' },
    { q: 'An outlet says fewer arrived.', a: 'They record what arrived. The difference stays on record for the farm manager.' },
    ...COMMON,
  ],
  clerk: [
    { q: 'I entered a wrong figure.', a: 'Find it in your records, tap it, then Report a mistake. Say what is right. The farm manager corrects it.' },
    { q: 'Where do I record feed and medicine?', a: 'The inventory clerk issues feed to you and you confirm what arrived. Then record the feed each house ate with Feed eaten.' },
    { q: 'Feed issued or feed eaten?', a: 'Issued is what left the store for you. Eaten is what the birds in each house finished. The rest is still with you.' },
    { q: 'Do I still sell at the farm counter?', a: 'Yes. Your own account now has Sales and Money. Open count in the morning, record each sale, close in the evening.' },
    { q: 'Cracked or damaged?', a: 'Cracked eggs can still be sold. Damaged or broken eggs are written off.' },
    { q: 'I forgot to record yesterday.', a: 'You can only record today. The farm manager can enter yesterday.' },
    { q: 'New hens arrived.', a: 'Houses and flocks, New flock. The flock already in the house keeps its records.' },
    ...COMMON,
  ],
  store: [
    { q: 'I entered a wrong figure.', a: 'Find it in your records, tap it, then Report a mistake. Say what is right. The farm manager corrects it.' },
    { q: 'Where do I record payments?', a: 'You record quantities only. Give the delivery note to the farm manager.' },
    { q: 'An item is not in the list.', a: 'On the Received form choose New item. It is added with its first delivery.' },
    { q: 'The milling will not save.', a: 'It names the material that is short. Record the delivery or count that material, then try again.' },
    { q: 'The store shows less than I can see.', a: 'A delivery was not recorded. Record it, or count the store.' },
    ...COMMON,
  ],
  manager: [
    { q: 'A day was missed.', a: 'Days with gaps opens the right sheet. You can enter up to 62 days back.' },
    { q: 'How do I read a count?', a: 'Each count says what the app expected, what was counted, and short or over. Grades that are off show underneath. If a day was missed, it says since when.' },
    { q: 'Why is a cash count over or short?', a: 'Often a sale was entered with the wrong amount, or money was handed over without recording it. Check the day\'s sales and money moved first.' },
    { q: 'A count shows a big variance nobody can explain.', a: 'If records from before the app were never entered, tap the count, then Correct, and choose Stock from before the app. It becomes the starting stock.' },
    { q: 'The inventory clerk entered a store record wrongly.', a: 'Find it under Feed or the Feed mill, tap it, then Correct. Every change shows to the owner.' },
    { q: 'I changed a price. What about old sales?', a: 'New prices apply from now. Earlier sales keep their price.' },
    { q: 'The tank keeps showing low.', a: 'Check the tank size under Settings, then record a fresh tank reading.' },
    { q: 'Why can I not see the owner in Staff?', a: 'Only the owner manages owner accounts.' },
    { q: 'The report says the lay target is not realistic.', a: 'Use Edit flock to set each house\'s breed and a realistic expected lay rate.' },
    ...COMMON,
  ],
  owner: [
    { q: 'A figure looks wrong.', a: 'Tap the record, then Report a mistake. The farm manager checks and corrects it.' },
    { q: 'Why can I not enter a record?', a: 'The owner account is view-only, so every figure comes from the person who did the work.' },
    { q: 'A figure looks wrong.', a: 'Open Activity and pick the location. Each record shows who entered it and when.' },
    { q: 'Someone lost their two-step phone.', a: 'Settings, Staff, Manage, Reset two-step sign-in.' },
    { q: 'What is the breed guide in the report?', a: 'Each flock is judged against the Hy-Line Brown standard for its age, unless a realistic target is set.' },
    ...COMMON,
  ],
};

/** Words people use for things the app names differently. */
const SYNONYMS: Record<string, string> = {
  sell: 'sale', sold: 'sale', mpesa: 'till', money: 'cash', dead: 'mortality', died: 'mortality', broken: 'damaged', count: 'count',
  deliver: 'delivery', receive: 'delivery', water: 'water', feed: 'feed', password: 'password', excel: 'workbook',
};

/** Lower-case words, synonyms added. */
export function words(q: string): string[] {
  const w = q.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((x) => x.length > 1);
  return [...new Set(w.flatMap((x) => (SYNONYMS[x] ? [x, SYNONYMS[x]] : [x])))];
}
/** How well a query matches a title and some body text: title words count three times. 0 means no match. */
export function score(q: string[], title: string, body = ''): number {
  if (!q.length) return 0;
  const t = title.toLowerCase(), b = body.toLowerCase();
  let s = 0, hit = 0;
  for (const w of q) {
    const inT = t.includes(w), inB = b.includes(w);
    if (inT) s += t.split(/[^a-z0-9]+/).some((x) => x.startsWith(w)) ? 4 : 3;
    else if (inB) s += 1;
    if (inT || inB) hit++;
  }
  return hit ? s * (hit / q.length) : 0;
}

export const whoOf = (role: Role, isVan: boolean): Who => (role === 'pos' && isVan ? 'van' : role);
/** Who a signed-in person is for help and search: the van driver is a sales point on the van. */
export const whoFor = (D: Dashboard): Who => whoOf(D.me.role, D.me.role === 'pos' && !!D.me.location_id && D.locations.find((l) => l.id === D.me.location_id)?.kind === 'van');
