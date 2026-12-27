import type { MediaSpeaker, SpeakerProfile } from "@vod-search/contracts"

const colorCount = 8

/** Colour of the nth detected voice in a video. */
export function voiceColor(index: number): string {
  return `var(--speaker-${(index % colorCount) + 1})`
}

/** Colour of a named speaker. It stays the same in every video. */
export function profileColor(profileId: string): string {
  let hash = 0
  for (const character of profileId) hash = (hash * 31 + character.charCodeAt(0)) >>> 0
  return voiceColor(hash)
}

/**
 * Colours for every voice in one video. Named speakers keep their own colour;
 * the other voices take the colours that are left, so two voices rarely clash.
 */
export function speakerColors(speakers: MediaSpeaker[]): Map<number, string> {
  const colors = new Map<number, string>()
  for (const speaker of speakers) if (speaker.profileId) colors.set(speaker.id, profileColor(speaker.profileId))
  const used = new Set(colors.values())
  let next = 0
  for (const speaker of speakers) {
    if (colors.has(speaker.id)) continue
    while (next < colorCount && used.has(voiceColor(next))) next += 1
    colors.set(speaker.id, voiceColor(next))
    next += 1
  }
  return colors
}

/** People whose name fits what was typed. Names with a word that starts that way come before those that only contain it. */
export function matchProfiles(profiles: SpeakerProfile[], typed: string, suggestedId: string | null = null): { profiles: SpeakerProfile[]; startsWord: boolean } {
  const needle = typed.toLocaleLowerCase()
  const startsWord = (profile: SpeakerProfile): boolean => ` ${profile.name.toLocaleLowerCase()}`.includes(` ${needle}`)
  const matching = profiles
    .filter((profile) => profile.name.toLocaleLowerCase().includes(needle))
    .sort((left, right) => Number(startsWord(right)) - Number(startsWord(left))
      || Number(right.id === suggestedId) - Number(left.id === suggestedId)
      || right.sampleCount - left.sampleCount)
  return { profiles: matching, startsWord: matching.some(startsWord) }
}

export function findProfile(profiles: SpeakerProfile[], id: string | null): SpeakerProfile | undefined {
  return id === null ? undefined : profiles.find((profile) => profile.id === id)
}
