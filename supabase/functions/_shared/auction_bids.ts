import { adminClient } from './core.ts'

type Client = ReturnType<typeof adminClient>

export function parseBidAmount(message: string): number | null {
  const match = message.match(/^\s*\$?\s*([0-9]+)\s*(?:pesos?|mxn)?\s*$/i)
  if (!match) return null
  const amount = Number(match[1])
  return Number.isSafeInteger(amount) ? amount : null
}

export async function recomputeAuctionItemBids(
  client: Client,
  publication: Record<string, any>,
  itemId: string,
  persistFeedback = false,
) {
  const { data: comments, error } = await client
    .from('meta_comments')
    .select('id,message,meta_created_at')
    .eq('publication_item_id', itemId)
    .order('meta_created_at', { ascending: true })
    .order('id', { ascending: true })
  if (error) throw error

  let highest: number | null = null
  const increment = Number(publication.bid_increment)
  const startingBid = Number(publication.starting_bid)
  const endsAt = new Date(publication.ends_at).getTime()

  function nextValidBid(after: number | null, attempted: number | null) {
    let minimum = after === null ? startingBid : after + increment
    if (attempted !== null && attempted >= minimum) minimum = attempted + 1
    return startingBid + Math.ceil((minimum - startingBid) / increment) * increment
  }

  for (const comment of comments ?? []) {
    const amount = parseBidAmount(String(comment.message ?? ''))
    const createdAt = new Date(comment.meta_created_at).getTime()
    const previousHighest = highest
    const nextMinimum = nextValidBid(previousHighest, amount)
    let reason: string | null = null
    let valid = false

    if (amount === null) reason = 'format'
    else if (createdAt >= endsAt) reason = 'after_close'
    else if (highest === null) {
      valid = amount >= startingBid && (amount - startingBid) % increment === 0
      if (!valid) reason = 'minimum_bid'
    } else if (amount < highest) reason = 'below_current'
    else if (amount === highest) reason = 'repeated_bid'
    else {
      valid = amount >= highest + increment &&
        (amount - startingBid) % increment === 0
      if (!valid) reason = 'minimum_bid'
    }

    if (persistFeedback) {
      const { error: commentError } = await client
        .from('meta_comments')
        .update({
          bid_validation_reason: reason,
          bid_previous_highest: previousHighest,
          bid_next_minimum: nextMinimum,
        })
        .eq('id', comment.id)
      if (commentError) throw commentError
    }

    if (amount !== null) {
      const { error: bidError } = await client.from('bids').upsert({
        comment_id: comment.id,
        publication_item_id: itemId,
        amount,
        meta_created_at: comment.meta_created_at,
        is_valid: valid,
        rejection_reason: reason,
      }, { onConflict: 'comment_id' })
      if (bidError) throw bidError
    } else {
      const { error: bidError } = await client
        .from('bids')
        .update({ is_valid: false, rejection_reason: 'format' })
        .eq('comment_id', comment.id)
      if (bidError) throw bidError
    }

    if (valid) highest = amount
  }

  const { data: winningBid, error: winnerError } = await client
    .from('bids')
    .select('comment_id,amount')
    .eq('publication_item_id', itemId)
    .eq('is_valid', true)
    .order('amount', { ascending: false })
    .order('meta_created_at', { ascending: true })
    .limit(1)
    .maybeSingle()
  if (winnerError) throw winnerError

  const { error: itemError } = await client
    .from('publication_items')
    .update({
      winning_comment_id: winningBid?.comment_id ?? null,
      winning_amount: winningBid?.amount ?? null,
      resolution_status: 'open',
    })
    .eq('id', itemId)
  if (itemError) throw itemError
}
