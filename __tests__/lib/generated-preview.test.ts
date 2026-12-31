import { describe, expect, it } from "vitest";
import { GENERATED_PREVIEW_KEY, parseGeneratedPreview, storeGeneratedPreview, withPreviewDraft } from "@/lib/trips/generated-preview";
const plan = { title: "Seoul afternoon", city: "Seoul", days: 1, dailyPlans: [{ day: 1, theme: "A quiet afternoon", activities: [{ name: "A sourced stop", description: "Walk here", time: "10:00", address: "Original address" }] }] };
const id = "550e8400-e29b-41d4-a716-446655440000";
describe("generated trip browser recovery", () => {
 it("retains all generated activity details and one stable save ID through auth/payment", () => {
  let raw="";storeGeneratedPreview({setItem:(key,value)=>{expect(key).toBe(GENERATED_PREVIEW_KEY);raw=value;}},plan,100,id);
  expect(parseGeneratedPreview(raw,101)).toMatchObject({id,itinerary:plan});
 });
 it("keeps the original draft for 30 days without extending the 24-hour transfer link", () => {
  const day = 86_400_000;
  const raw = JSON.stringify({ version: 1, id, createdAt: 100, itinerary: plan });
  const path = "/itineraries/preview?continue=save";
  expect(withPreviewDraft(path, raw, 99 + day)).toBe(path + "&draft=" + id);
  expect(withPreviewDraft(path, raw, 100 + day)).toBe(path);
  for (const now of [100 + day, 99 + 30 * day]) {
    expect(parseGeneratedPreview(raw, now)).toEqual(JSON.parse(raw));
  }
  expect(parseGeneratedPreview(raw, 100 + 30 * day)).toBeNull();
 });
 it("orders old browser and cached plans by clock time, with ties and unknown times stable", () => {
  const times = ["9 PM", "12:01 PM", "15:00", "12:00 am", "09:00", "9:00 AM", "25:00", "12 PM", "09:60", "00:30"];
  const dailyPlans = [{ day: 1, activities: times.map(time => ({ name: time, time })) }];
  const raw = JSON.stringify({ version: 1, id, createdAt: 100, itinerary: { ...plan, dailyPlans } });
  expect(parseGeneratedPreview(raw, 101)?.itinerary.dailyPlans[0].activities.map(a => a.name))
    .toEqual(["12:00 am", "00:30", "09:00", "9:00 AM", "12 PM", "12:01 PM", "15:00", "9 PM", "25:00", "09:60"]);
 });
 it("refuses corrupt, future, expired and oversized drafts", () => {
  let raw="";storeGeneratedPreview({setItem:(_,v)=>{raw=v;}},plan,100,id);
  for(const [value,now] of [[raw,99],[raw,100 + 30 * 86_400_000],["{",100],["x".repeat(512001),100]] as const)expect(parseGeneratedPreview(value,now)).toBeNull();
 });
 it("refuses malformed plans and surfaces storage failure before claiming a save", () => {
  expect(()=>storeGeneratedPreview({setItem:()=>{}},{...plan,dailyPlans:[]},100,id)).toThrow();
  expect(()=>storeGeneratedPreview({setItem:()=>{throw Error('full');}},plan,100,id)).toThrow('full');
 });
});
