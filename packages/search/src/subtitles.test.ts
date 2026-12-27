import { describe, expect, it } from "vitest"
import { decodeSubtitle, parseAss, parseSrt, parseTimestamp, parseVtt } from "./subtitles.js"

describe("subtitle parsing", () => {
  it("parses SRT timestamps and markup", () => {
    const result = parseSrt(`1\n00:00:01,250 --> 00:00:03,500\n<i>Hello</i> &amp; welcome\n\n2\n00:00:04,000 --> 00:00:05,000\nNext line.`)
    expect(result).toEqual([
      { startMs: 1250, endMs: 3500, text: "Hello & welcome" },
      { startMs: 4000, endMs: 5000, text: "Next line." }
    ])
  })

  it("parses WEBVTT cue settings", () => {
    const result = parseVtt("WEBVTT\n\n00:01.000 --> 00:02.500 align:start\nKalphite King")
    expect(result).toEqual([{ startMs: 1000, endMs: 2500, text: "Kalphite King" }])
  })

  it("parses ASS dialogue", () => {
    const result = parseAss("[Events]\nDialogue: 0,0:00:02.00,0:00:04.20,Default,,0,0,0,,I died\\Nat KK")
    expect(result).toEqual([{ startMs: 2000, endMs: 4200, text: "I died at KK" }])
  })

  it("decodes entities once before removing encoded markup", () => {
    const result = parseSrt("1\n00:00:01,000 --> 00:00:02,000\n&lt;b&gt;Safe&lt;/b&gt; &amp;lt;literal&amp;gt;")
    expect(result).toEqual([{ startMs: 1000, endMs: 2000, text: "Safe &lt;literal&gt;" }])
  })

  it("handles large unterminated markup without backtracking", () => {
    const text = `{\\${"x{".repeat(20_000)}safe`
    const result = parseSrt(`1\n00:00:01,000 --> 00:00:02,000\n${text}`)
    expect(result[0]?.text).toBe(text)
  })

  it("keeps only the new line of each rolling YouTube caption", () => {
    const result = parseVtt(`WEBVTT
Kind: captions
Language: en

00:00:00.160 --> 00:00:02.389 align:start position:0%
\x20
what's<00:00:00.320><c> up</c><00:00:00.480><c> everybody</c>

00:00:02.389 --> 00:00:02.399 align:start position:0%
what's up everybody
\x20

00:00:02.399 --> 00:00:04.470 align:start position:0%
what's up everybody
welcome<00:00:02.560><c> back</c>

00:00:04.470 --> 00:00:04.480 align:start position:0%
welcome back
\x20

00:00:04.480 --> 00:00:06.000 align:start position:0%
welcome back
today<00:00:04.960><c> we</c><00:00:05.120><c> fight</c>
`)
    expect(result).toEqual([
      { startMs: 160, endMs: 2399, text: "what's up everybody" },
      { startMs: 2399, endMs: 4480, text: "welcome back" },
      { startMs: 4480, endMs: 6000, text: "today we fight" }
    ])
  })

  it("keeps words that are said again rather than carried over", () => {
    const result = parseSrt(`1\n00:00:01,000 --> 00:00:02,000\nNo\n\n2\n00:00:02,000 --> 00:00:03,000\nNo way\n\n3\n00:00:09,000 --> 00:00:10,000\nNo way`)
    expect(result.map((segment) => segment.text)).toEqual(["No", "No way", "No way"])
  })

  it("rejects invalid timestamps", () => {
    expect(parseTimestamp("00:61:00.000")).toBeNull()
  })
})

describe("decodeSubtitle", () => {
  const text = "Pokémon’s café"
  const utf8 = (value: string) => new TextEncoder().encode(value)
  const utf16 = (value: string, littleEndian: boolean) => {
    const view = new DataView(new ArrayBuffer(value.length * 2))
    for (let index = 0; index < value.length; index += 1) view.setUint16(index * 2, value.charCodeAt(index), littleEndian)
    return new Uint8Array(view.buffer)
  }

  it("reads Unicode files with and without a byte order mark", () => {
    expect(decodeSubtitle(utf8(text))).toBe(text)
    expect(decodeSubtitle(utf8(`\uFEFF${text}`))).toBe(text)
    expect(decodeSubtitle(utf16(`\uFEFF${text}`, true))).toBe(text)
    expect(decodeSubtitle(utf16(`\uFEFF${text}`, false))).toBe(text)
    expect(decodeSubtitle(new Uint8Array())).toBe("")
  })

  it("reads files saved in the Windows code page", () => {
    expect(decodeSubtitle(Uint8Array.of(0x43, 0x61, 0x66, 0xe9, 0x92, 0x73))).toBe("Café’s")
  })
})
