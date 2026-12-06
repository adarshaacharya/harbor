// The team shown on the home page: what each agent is doing right now and what it works with.
// One shop's day (Linden & Thread), so the names and numbers agree across the page.

export type AgentState = 'work' | 'wait' | 'done' | 'idle'

export interface Agent {
  id: string
  side: 'front' | 'back'
  name: string
  icon: string
  job: string
  state: AgentState
  now: string
  steps: string[]
  result: { photo?: string; title: string; detail: string; tag: string; tone: 'ok' | 'wait' }
  remembers: string[]
  follows: string[]
  uses: string[]
  never: string
}

export const stateLabel: Record<AgentState, string> = {
  work: 'Working',
  wait: 'Needs you',
  done: 'Done',
  idle: 'Ready',
}

const jacket = '/photos/denim-jacket.jpg'

export const agents: Agent[] = [
  {
    id: 'shop',
    side: 'front',
    name: 'Shop assistant',
    icon: 'message-circle',
    job: 'Answers, sells and takes orders',
    state: 'work',
    now: 'Helping Daniel on WhatsApp',
    steps: [
      'Daniel asked for “a denim jacket under $80”',
      'Searched 214 products by look, size and price',
      'Sent 3 jackets with photos',
      'He picked the Washed blue in L',
    ],
    result: { photo: jacket, title: 'Order #4832 · $78', detail: 'Payment link sent', tag: 'Created', tone: 'ok' },
    remembers: ['Size L', 'Prefers WhatsApp', '2 orders'],
    follows: ['Product finder', 'Bargaining · up to 5% off'],
    uses: ['Catalogue', 'Orders', 'Payment links'],
    never: 'Makes up a price. Prices come from your catalogue.',
  },
  {
    id: 'returns',
    side: 'front',
    name: 'Returns agent',
    icon: 'rotate-ccw',
    job: 'Damage photos, exchanges and refunds',
    state: 'wait',
    now: 'Refund $48 · needs you',
    steps: [
      'Emma sent a photo: the seam is torn',
      'Found order #4821, delivered Tuesday',
      'Offered an exchange first, as your rules say',
      'Emma would rather have her money back',
    ],
    result: { title: 'Refund $48 to Emma', detail: 'Order #4821', tag: 'Your OK', tone: 'wait' },
    remembers: ['4 orders', 'No past returns'],
    follows: ['Returns · v3', '4 of 4 tests pass'],
    uses: ['Orders', 'Couriers', 'Refunds'],
    never: 'Refunds without you. Every refund waits for your OK.',
  },
  {
    id: 'tracking',
    side: 'front',
    name: 'Order tracking agent',
    icon: 'truck',
    job: 'Where it is, when it lands',
    state: 'work',
    now: 'Checking #4807 with DHL',
    steps: [
      'Sofia asked where her order is',
      'Sent her a one-time code to prove it’s her',
      'Checked #4807 with DHL',
      'Told her: arriving today by 6 PM',
    ],
    result: { title: 'Order #4807', detail: 'Out for delivery', tag: 'Answered', tone: 'ok' },
    remembers: ['Email', '1 order'],
    follows: ['Order tracking', 'Check who’s asking'],
    uses: ['Orders', 'DHL tracking'],
    never: 'Shows an order before the customer proves who they are.',
  },
  {
    id: 'size',
    side: 'front',
    name: 'Size guide agent',
    icon: 'ruler',
    job: 'The right size, first time',
    state: 'idle',
    now: 'Suggested M for Hana',
    steps: [
      'Hana asked: M or L in the denim jacket?',
      'Read the size chart for that jacket',
      'Her last two jackets were M and she kept both',
      'Suggested M',
    ],
    result: { title: 'Size M', detail: 'Based on 2 past orders', tag: 'Answered', tone: 'ok' },
    remembers: ['M in jackets', 'Kept 2 of 2'],
    follows: ['Size guide'],
    uses: ['Catalogue', 'Size charts'],
    never: 'Guesses. When it isn’t sure, it says so.',
  },
  {
    id: 'ops',
    side: 'back',
    name: 'Operations agent',
    icon: 'layout-grid',
    job: 'Your daily routines and reports',
    state: 'done',
    now: 'Morning report sent · 7:02 AM',
    steps: [
      'Read yesterday’s orders, payments and chats',
      'Wrote your morning report',
      'Sent it to you on WhatsApp at 7:02 AM',
    ],
    result: { title: '18 orders · $1,240', detail: '2 unpaid · 1 return · 3 low on stock', tag: 'Sent', tone: 'ok' },
    remembers: ['You like it short', 'Numbers first'],
    follows: ['Morning report'],
    uses: ['Reports', 'Messages'],
    never: 'Changes your data. It can only read.',
  },
  {
    id: 'stock',
    side: 'back',
    name: 'Stock agent',
    icon: 'package',
    job: 'Restocks before you run out',
    state: 'wait',
    now: '24 denim jackets · needs you',
    steps: [
      'Denim jacket M: 3 left, selling 6 a week',
      'Checked the supplier’s last price: $31',
      'Drafted an order for 24',
    ],
    result: { photo: jacket, title: '24 × Denim jacket · $744', detail: 'Northside Denim · 5 days', tag: 'Your OK', tone: 'wait' },
    remembers: ['Northside Denim', '5-day lead time'],
    follows: ['Keep 3 weeks of stock'],
    uses: ['Products', 'Supplier orders'],
    never: 'Orders from a supplier without you.',
  },
  {
    id: 'money',
    side: 'back',
    name: 'Money agent',
    icon: 'wallet',
    job: 'Payments, payouts and who owes',
    state: 'work',
    now: 'Matching today’s payments',
    steps: [
      'Matched 12 payments to their orders',
      'Found $56 from Hana unpaid after 2 days',
      'Sent her a friendly reminder',
    ],
    result: { title: '$56 reminder sent', detail: 'Order #4826', tag: 'Done', tone: 'ok' },
    remembers: ['Hana pays within 3 days'],
    follows: ['Payment reminders'],
    uses: ['Payments', 'Expenses'],
    never: 'Moves money. It only records and reminds.',
  },
  {
    id: 'marketing',
    side: 'back',
    name: 'Marketing agent',
    icon: 'megaphone',
    job: 'Posts in your voice',
    state: 'wait',
    now: 'Thursday’s post · needs you',
    steps: [
      'Picked the denim jacket: 12 saves this week',
      'Wrote a post in your voice',
      'Scheduled it for Thursday, 6 PM',
    ],
    result: { photo: jacket, title: '“Back in M and L. Washed blue, $78.”', detail: 'Instagram · Thu 6 PM', tag: 'Your OK', tone: 'wait' },
    remembers: ['Warm and short', 'Few hashtags'],
    follows: ['Your brand voice'],
    uses: ['Posts', 'Instagram', 'Facebook'],
    never: 'Posts anything without you.',
  },
]
