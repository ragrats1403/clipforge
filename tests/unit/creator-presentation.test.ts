import {describe,it,expect} from 'vitest';
import {balancedCaptionLayout,buildCaptionPresentation,CAPTION_PRESENTATION_PROFILES,serializeCaptionPresentationAss} from '@clip/caption-engine';
describe('creator caption presentation regression',()=>{
 it('balances fallback by visual width, not the number of differently sized words',()=>{
  const text='But none of that tells you whether a viewer understands your explanation';
  const result=balancedCaptionLayout(text.split(' ').map(text=>({text})),CAPTION_PRESENTATION_PROFILES.BOLD_HIGHLIGHT);
  expect(result.lines.join(' ')).toBe(text);expect(result.lines).toHaveLength(2);
  expect(Math.abs(result.lines[0]!.length-result.lines[1]!.length)).toBeLessThan(14);
  expect(result.fontSize).toBeGreaterThanOrEqual(54);
 });
 it('fits only an over-wide cue horizontally without reducing the preset font floor or changing text/timing',()=>{
  const text='But none of that tells you whether a viewer understands your explanation',cue={id:'c',sequence:1,startMs:123,endMs:912,text,sourceStartWordId:'w',sourceEndWordId:'w',sourceStartWordIndex:0,sourceEndWordIndex:0};
  const presentation=buildCaptionPresentation([cue],[],0,1000,CAPTION_PRESENTATION_PROFILES.BOLD_HIGHLIGHT),item=presentation.cues[0]!;
  expect(item).toMatchObject({startMs:123,endMs:912,fontSize:54});expect(item.lines.join(' ')).toBe(text);expect(item.horizontalScale).toBeGreaterThanOrEqual(80);expect(item.horizontalScale).toBeLessThan(100);expect(serializeCaptionPresentationAss(presentation)).toContain(`\\fscx${item.horizontalScale}`);
  expect(buildCaptionPresentation([{...cue,text:'Short caption'}],[],0,1000,CAPTION_PRESENTATION_PROFILES.CLEAN).cues[0]!.horizontalScale).toBe(100);
 });
});
