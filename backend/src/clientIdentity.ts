export function normalizePhone(value: string | null | undefined) {
  const digits = (value ?? '').replace(/\D/g, '')
  if (!digits) return ''
  const canonicalDigits = digits.length === 10
    ? `7${digits}`
    : digits.length === 11 && digits.startsWith('8')
      ? `7${digits.slice(1)}`
      : digits
  return `+${canonicalDigits}`
}

export function normalizeTelegramUsername(value: string | null | undefined) {
  return (value ?? '').normalize('NFKC').trim().replace(/^@+/, '').toLowerCase()
}

export function normalizeMaxIdentity(value: string | null | undefined) {
  const input = (value ?? '').trim()
  if (!input) return ''
  if (input.startsWith('+') || /^\d[\d\s().-]*$/.test(input)) return normalizePhone(input)
  return input.replace(/^@+/, '').toLowerCase()
}

type ClientLead = { id: string; name?: string; phone?: string | null; telegramUsername?: string | null; maxUsername?: string | null; appointmentSlot?: string | null; createdAt: string | Date }
type ClientRecord = {
  id: string
  name: string
  phone: string | null
  telegramUsername: string | null
  maxUsername?: string | null
  notes: string
  totalSpent: string | number | { toString(): string }
  lastVisitDate: string | Date | null
  leads: ClientLead[]
}

export function groupClientsByIdentity<T extends ClientRecord>(clients: T[]) {
  const parents = clients.map((_, index) => index)
  const find = (index: number): number => parents[index] === index ? index : (parents[index] = find(parents[index]!))
  const phonesByRoot = clients.map((client) => new Set(
    [client.phone, ...client.leads.map((lead) => lead.phone)]
      .map(normalizePhone)
      .filter(Boolean),
  ))
  const usernamesByRoot = clients.map((client) => new Set(
    [client.telegramUsername, ...client.leads.map((lead) => lead.telegramUsername)]
      .map(normalizeTelegramUsername)
      .filter(Boolean),
  ))
  const maxContactsByRoot = clients.map((client) => new Set(
    [client.maxUsername, ...client.leads.map((lead) => lead.maxUsername)]
      .map(normalizeMaxIdentity)
      .filter(Boolean),
  ))
  const intersects = (left: Set<string>, right: Set<string>) => [...left].some((value) => right.has(value))
  const canMerge = (leftRoot: number, rightRoot: number) => {
    if (leftRoot === rightRoot) return true
    const sharedPhone = intersects(phonesByRoot[leftRoot]!, phonesByRoot[rightRoot]!)
    const sharedUsername = intersects(usernamesByRoot[leftRoot]!, usernamesByRoot[rightRoot]!)
    const sharedMax = intersects(maxContactsByRoot[leftRoot]!, maxContactsByRoot[rightRoot]!)
    const phoneConflict = phonesByRoot[leftRoot]!.size > 0 && phonesByRoot[rightRoot]!.size > 0 && !sharedPhone
    const usernameConflict = usernamesByRoot[leftRoot]!.size > 0 && usernamesByRoot[rightRoot]!.size > 0 && !sharedUsername
    const maxConflict = maxContactsByRoot[leftRoot]!.size > 0 && maxContactsByRoot[rightRoot]!.size > 0 && !sharedMax
    return !phoneConflict && !usernameConflict && !maxConflict && (sharedPhone || sharedUsername || sharedMax)
  }
  const union = (left: number, right: number) => {
    const leftRoot = find(left)
    const rightRoot = find(right)
    if (leftRoot === rightRoot || !canMerge(leftRoot, rightRoot)) return

    parents[rightRoot] = leftRoot
    phonesByRoot[leftRoot] = new Set([...phonesByRoot[leftRoot]!, ...phonesByRoot[rightRoot]!])
    usernamesByRoot[leftRoot] = new Set([...usernamesByRoot[leftRoot]!, ...usernamesByRoot[rightRoot]!])
    maxContactsByRoot[leftRoot] = new Set([...maxContactsByRoot[leftRoot]!, ...maxContactsByRoot[rightRoot]!])
  }
  const keysForClient = (index: number) => [
    ...[...phonesByRoot[index]!].map((phone) => `phone:${phone}`),
    ...[...usernamesByRoot[index]!].map((username) => `telegram:${username}`),
    ...[...maxContactsByRoot[index]!].map((username) => `max:${username}`),
  ]
  const completeOwners = new Map<string, number[]>()
  clients.forEach((_, index) => {
    if (!phonesByRoot[index]!.size || !usernamesByRoot[index]!.size) return
    for (const contact of keysForClient(index)) {
      const owners = completeOwners.get(contact) ?? []
      for (const owner of owners) {
        const ownerRoot = find(owner)
        const clientRoot = find(index)
        if (canMerge(ownerRoot, clientRoot)
          && intersects(phonesByRoot[ownerRoot]!, phonesByRoot[clientRoot]!)
          && intersects(usernamesByRoot[ownerRoot]!, usernamesByRoot[clientRoot]!)) union(owner, index)
      }
      owners.push(index)
      completeOwners.set(contact, owners)
    }
  })

  const contactsByClient = clients.map((_, index) => keysForClient(index))
  const contactOwners = new Map<string, number[]>()
  contactsByClient.forEach((contacts, index) => {
    for (const contact of contacts) {
      const owners = contactOwners.get(contact) ?? []
      owners.push(index)
      contactOwners.set(contact, owners)
    }
  })
  contactsByClient.forEach((contacts, index) => {
    if (phonesByRoot[index]!.size && usernamesByRoot[index]!.size) return
    for (const contact of contacts) {
      const owners = contactOwners.get(contact) ?? []
      const roots = [...new Set([find(index), ...owners.map(find)])]
      const hasConflictingOwners = roots.some((root, rootIndex) => roots.slice(rootIndex + 1).some((other) => !canMerge(root, other)))
      if (!hasConflictingOwners) for (const owner of owners) union(owner, index)
    }
  })
  const grouped = new Map<number, T[]>()
  clients.forEach((client, index) => {
    const root = find(index)
    const group = grouped.get(root)
    if (group) group.push(client)
    else grouped.set(root, [client])
  })

  return [...grouped.values()].map((group) => {
    const primary = group[0]!
    const allLeads = new Map(group.flatMap((client) => client.leads).map((lead) => [lead.id, lead]))
    const chronologicalLeads = [...allLeads.values()].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    const namesByPhone = new Map<string, Map<string, { name: string; count: number; latestAt: string | Date }>>()
    const namesByUsername = new Map<string, Map<string, { name: string; count: number; latestAt: string | Date }>>()
    const namesByMax = new Map<string, Map<string, { name: string; count: number; latestAt: string | Date }>>()
    const collect = (map: Map<string, Map<string, { name: string; count: number; latestAt: string | Date }>>, contact: string, name: string, date: string | Date) => {
      const names = map.get(contact) ?? new Map()
      const key = name.trim().toLocaleLowerCase('ru-RU')
      const existing = names.get(key)
      if (existing) { existing.count += 1; if (new Date(date) > new Date(existing.latestAt)) existing.latestAt = date }
      else names.set(key, { name: name.trim(), count: 1, latestAt: date })
      map.set(contact, names)
    }
    for (const lead of chronologicalLeads) {
      const name = lead.name?.trim()
      if (!name) continue
      if (lead.phone) collect(namesByPhone, normalizePhone(lead.phone), name, lead.createdAt)
      const username = normalizeTelegramUsername(lead.telegramUsername)
      if (username) collect(namesByUsername, username, name, lead.createdAt)
      const max = normalizeMaxIdentity(lead.maxUsername)
      if (max) collect(namesByMax, max, name, lead.createdAt)
    }
    const phones = new Set(group.flatMap((client) => [client.phone, ...client.leads.map((lead) => lead.phone)]).map(normalizePhone).filter(Boolean))
    const usernames = new Set(group.flatMap((client) => [client.telegramUsername, ...client.leads.map((lead) => lead.telegramUsername)]).map(normalizeTelegramUsername).filter(Boolean))
    const maxContacts = new Set(group.flatMap((client) => [client.maxUsername, ...client.leads.map((lead) => lead.maxUsername)]).map(normalizeMaxIdentity).filter(Boolean))
    const aliasesFor = (map: Map<string, Map<string, { name: string; count: number; latestAt: string | Date }>>, contacts: Set<string>) => {
      const aliases = new Map<string, { name: string; count: number; latestAt: string | Date }>()
      for (const contact of contacts) for (const [key, alias] of map.get(contact) ?? []) {
        const existing = aliases.get(key)
        if (existing) { existing.count += alias.count; if (new Date(alias.latestAt) > new Date(existing.latestAt)) existing.latestAt = alias.latestAt }
        else aliases.set(key, { ...alias })
      }
      return [...aliases.values()].sort((a, b) => new Date(b.latestAt).getTime() - new Date(a.latestAt).getTime())
    }
    const phoneAliases = aliasesFor(namesByPhone, phones)
    const usernameAliases = aliasesFor(namesByUsername, usernames)
    const maxAliases = aliasesFor(namesByMax, maxContacts)
    const latestName = chronologicalLeads.find((lead) => lead.name?.trim())?.name?.trim()
    const notes = [...new Set(group.map((client) => client.notes.trim()).filter(Boolean))]
    const visitDates = group.map((client) => client.lastVisitDate).filter((value): value is string | Date => value !== null)
    const lastVisitDate = visitDates.sort((a, b) => new Date(b).getTime() - new Date(a).getTime())[0] ?? null
    const leads = [...allLeads.values()].sort((a, b) => {
      const aDate = a.appointmentSlot ?? a.createdAt.toString()
      const bDate = b.appointmentSlot ?? b.createdAt.toString()
      return bDate.localeCompare(aDate)
    })
    return {
      ...primary,
      name: latestName ?? primary.name,
      sourceIds: group.map(({ id }) => id),
      phoneAliases,
      usernameAliases,
      maxAliases,
      notes: notes.join('\n\n'),
      totalSpent: group.reduce((sum, client) => sum + Number(client.totalSpent), 0),
      lastVisitDate,
      leads,
    }
  })
}
