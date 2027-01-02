import { describe, it, expect } from 'vitest';
import {
  cheapestVideoPrice,
  defaultVideoDuration,
  isFlatVideoPrice,
  maxVideoRequestLength,
  pricedVideoSizes,
  videoDurationFrom,
  videoDurationWords,
} from './video-settings';
import { videoPrice } from './provider-cost';
import {
  isVideoRequestShapeValid,
  OFFERED_VIDEO_MODEL_KEYS,
  VIDEO_MODELS,
} from './server/generation/video-models';
import { buildVideoPrompt } from './server/generation/video-prompt';
import { CAMERA_MOVE_KEYS, ENVIRONMENT_KEYS } from './server/generation/video-moves';

describe('what the video bar offers', () => {
  it('leaves out the engine Kie no longer runs', () => {
    expect(OFFERED_VIDEO_MODEL_KEYS).not.toContain('seedance-2-5');
    expect(OFFERED_VIDEO_MODEL_KEYS).toHaveLength(6);
  });

  it('can sell every duration it lists, at a size it shows', () => {
    for (const model of OFFERED_VIDEO_MODEL_KEYS) {
      const { durations, modes } = VIDEO_MODELS[model].capabilities;
      expect(durations).toContain(defaultVideoDuration(model));
      for (const duration of durations) {
        const sizes = pricedVideoSizes(model, duration);
        expect(sizes.length).toBeGreaterThan(0);
        for (const resolution of sizes) {
          expect(videoPrice(model, duration, resolution)).toBeGreaterThan(0);
          expect(isVideoRequestShapeValid({ model, mode: modes[0]!, duration, resolution })).toBe(
            true,
          );
        }
      }
    }
  });

  it('starts on the longest clip when every length costs the same, on 5 s otherwise', () => {
    expect(defaultVideoDuration('veo-3-1')).toBe(8);
    expect(defaultVideoDuration('gemini-omni')).toBe(10);
    expect(defaultVideoDuration('hailuo-2-3')).toBe(6);
    expect(defaultVideoDuration('kling-3-0')).toBe(5);
    expect(defaultVideoDuration('wan-2-7')).toBe(5);
  });

  it('shows only the sizes that have a price', () => {
    expect(pricedVideoSizes('veo-3-1', 8)).toEqual(['1080p']);
    expect(pricedVideoSizes('wan-2-7', 15)).toEqual(['720p', '1080p']);
    expect(pricedVideoSizes('hailuo-2-3', 10)).toEqual(['768P']);
  });

  it('says the durations in words', () => {
    expect(videoDurationWords('veo-3-1', 'fr')).toBe('4, 6 ou 8');
    expect(videoDurationWords('kling-3-0', 'fr')).toBe('3 à 15');
    expect(videoDurationWords('wan-2-7', 'en')).toBe('2 to 15');
    expect(videoDurationWords('hailuo-2-3', 'en')).toBe('6 or 10');
    expect(videoDurationWords('gemini-omni-1-2', 'fr')).toBe('3 à 15');
    expect(videoDurationWords('gemini-omni-1-2', 'fr', 'first_last')).toBe('3 à 10');
  });

  it('keeps the duration the user picked as far as the engine allows', () => {
    expect(videoDurationFrom('wan-2-7', 'first', 12)).toBe(12);
    expect(videoDurationFrom('gemini-omni-1-2', 'first', 12)).toBe(12);
    expect(videoDurationFrom('gemini-omni-1-2', 'first_last', 12)).toBe(10);
    expect(videoDurationFrom('veo-3-1', 'first', 5)).toBe(4);
    expect(videoDurationFrom('hailuo-2-3', 'first', 5)).toBe(6);
    expect(videoDurationFrom('veo-3-1', 'first', null)).toBe(8);
  });

  it('knows where the price does not move, and the cheapest clip', () => {
    expect(isFlatVideoPrice('veo-3-1', '1080p', true)).toBe(true);
    expect(isFlatVideoPrice('wan-2-7', '720p', false)).toBe(false);
    expect(isFlatVideoPrice('hailuo-2-3', '768P', false)).toBe(false);
    expect(cheapestVideoPrice('veo-3-1')).toBe(35);
    expect(cheapestVideoPrice('kling-3-0')).toBe(46);
    expect(cheapestVideoPrice('hailuo-2-3', 10)).toBe(50);
  });

  it('never lets a text push Kling past its 2,500 characters', () => {
    for (const camera of CAMERA_MOVE_KEYS) {
      for (const intensity of ['subtle', 'natural', 'dynamic'] as const) {
        const { prompt } = buildVideoPrompt({
          model: 'kling-3-0',
          camera,
          environment: [...ENVIRONMENT_KEYS],
          intensity,
          request: 'x'.repeat(maxVideoRequestLength('kling-3-0')),
        });
        expect(prompt.length).toBeLessThanOrEqual(2500);
      }
    }
  });
});
