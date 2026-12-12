import { createSupabaseAdmin } from './supabase';
import { BEAUTY_CATEGORY, beautyGroup } from '@/lib/spots/beauty-category.mjs';
import {
  normalizeStoredSpotPhotoUrls,
  summarizeSpotPhotos,
} from '@/lib/place-images';
import { inferSpotContextCity } from '@/lib/spots/city-context';
import { getSpotCoordinateValues } from '@/lib/spots/coordinates';
import {
  applyPublicSpotVisibilityFilters,
  shouldShowPublicSpot,
} from '@/lib/spots/public-quality';

/**
 * Recommendation Engine
 * Generates personalized spot recommendations based on user history
 */

export interface UserItinerary {
  id: string;
  city: string;
  activities: unknown;
  created_at: string;
}

type LocalizedField = string | Record<string, string> | null | undefined;

interface ItineraryActivity {
  name?: unknown;
}

interface ItineraryDay {
  activities?: unknown;
}

export interface RawRecommendationSpot {
  id: string;
  name: LocalizedField;
  description: LocalizedField;
  address: LocalizedField;
  category: string | null;
  subcategories: string[] | null;
  localley_score: number | null;
  location: unknown;
  photos: string[] | null;
  google_place_id?: string | null;
  verified: boolean | null;
  trending_score: number | null;
}

interface Spot {
  id: string;
  name: string;
  description: string;
  address: string;
  category: string;
  subcategories: string[];
  localley_score: number;
  location: unknown;
  lat: number;
  lng: number;
  photos: string[];
  hasRealPhoto: boolean;
  verified: boolean;
  trending_score: number;
}

interface RecommendedSpot extends Spot {
  recommendationScore: number;
  reason: string;
}

interface CategoryPreference {
  category: string;
  count: number;
  weight: number;
}

/** Score repository rows with the same rules for Supabase and preview D1. */
export function rankRecommendationRows(
  itineraries: UserItinerary[], spots: RawRecommendationSpot[], limit: number
): RecommendedSpot[] {
  if (itineraries.length === 0) {
    return spots.filter(spot => (spot.localley_score ?? 0) >= 5)
      .sort((a, b) => (b.localley_score ?? 0) - (a.localley_score ?? 0))
      .slice(0, limit)
      .map(spot => normalizeRecommendationSpot(spot, (spot.localley_score || 3) * 10, 'Popular hidden gem'));
  }
  const categoryPreferences = calculateCategoryPreferences(itineraries);
  const visitedCities = getVisitedCities(itineraries);
  return spots.filter(spot => (spot.localley_score ?? 0) >= 3)
    .map(spot => {
      const { score, reason } = matchesPreferences(
        normalizeRecommendationSpot(spot, 0, ''), categoryPreferences, visitedCities
      );
      return normalizeRecommendationSpot(spot, score, reason);
    })
    .sort((a, b) => b.recommendationScore - a.recommendationScore)
    .slice(0, limit);
}

/**
 * Extract activities from itinerary
 */
function extractActivities(itinerary: UserItinerary): string[] {
  try {
    const activities = typeof itinerary.activities === 'string'
      ? JSON.parse(itinerary.activities)
      : itinerary.activities;

    if (!Array.isArray(activities)) return [];

    const activityNames: string[] = [];

    (activities as ItineraryDay[]).forEach((day) => {
      if (Array.isArray(day.activities)) {
        (day.activities as ItineraryActivity[]).forEach((activity) => {
          if (typeof activity.name === 'string') {
            activityNames.push(activity.name.toLowerCase());
          }
        });
      }
    });

    return activityNames;
  } catch (error) {
    console.error('Error extracting activities:', error);
    return [];
  }
}

/**
 * Calculate category preferences from user's itinerary history
 */
export function calculateCategoryPreferences(itineraries: UserItinerary[]): CategoryPreference[] {
  const categoryCount: Record<string, number> = {};

  // Count categories from itineraries (inferred from activity keywords)
  itineraries.forEach((itinerary) => {
    const activities = extractActivities(itinerary);

    activities.forEach((activity) => {
      // Infer categories from activity names
      if (activity.includes('cafe') || activity.includes('coffee')) {
        categoryCount['Cafe'] = (categoryCount['Cafe'] || 0) + 1;
      }
      if (activity.includes('restaurant') || activity.includes('food') || activity.includes('eat')) {
        categoryCount['Food'] = (categoryCount['Food'] || 0) + 1;
      }
      if (activity.includes('market') || activity.includes('shopping')) {
        categoryCount['Market'] = (categoryCount['Market'] || 0) + 1;
      }
      if (activity.includes('bar') || activity.includes('club') || activity.includes('nightlife')) {
        categoryCount['Nightlife'] = (categoryCount['Nightlife'] || 0) + 1;
      }
      if (activity.includes('park') || activity.includes('outdoor') || activity.includes('nature')) {
        categoryCount['Outdoor'] = (categoryCount['Outdoor'] || 0) + 1;
      }
      const beauty = beautyGroup(activity);
      if (beauty && beauty !== 'Clinics') {
        categoryCount[BEAUTY_CATEGORY] = (categoryCount[BEAUTY_CATEGORY] || 0) + 1;
      }
    });
  });

  // Calculate weights (normalize to sum to 1)
  const total = Object.values(categoryCount).reduce((sum, count) => sum + count, 0) || 1;

  return Object.entries(categoryCount).map(([category, count]) => ({
    category,
    count,
    weight: count / total,
  }));
}

/**
 * Get cities user has visited from their itineraries
 */
function getVisitedCities(itineraries: UserItinerary[]): string[] {
  return [...new Set(itineraries.map((itinerary) => itinerary.city.toLowerCase()))];
}

/**
 * Check if spot matches user preferences
 */
function matchesPreferences(
  spot: Spot,
  preferences: CategoryPreference[],
  visitedCities: string[]
): { score: number; reason: string } {
  let score = 0;
  let reason = '';

  // Base score from Localley score (0-6 range normalized to 0-40)
  score += (spot.localley_score / 6) * 40;

  // Category match (up to 30 points)
  const categoryPref = preferences.find((pref) => pref.category === spot.category);
  if (categoryPref) {
    const categoryPoints = categoryPref.weight * 30;
    score += categoryPoints;
    reason = `Matches your interest in ${spot.category.toLowerCase()}`;
  }

  // Subcategory match (up to 10 points)
  const subcategoryMatch = spot.subcategories?.some((sub) =>
    preferences.some((pref) => sub.toLowerCase().includes(pref.category.toLowerCase()))
  );
  if (subcategoryMatch) {
    score += 10;
  }

  // Verified spot bonus (5 points)
  if (spot.verified) {
    score += 5;
  }

  // Trending bonus (5 points)
  if (spot.trending_score > 0.7) {
    score += 5;
    if (!reason) reason = 'Trending spot';
  }

  // High local score bonus (10 points for 5-6 score)
  if (spot.localley_score >= 5) {
    score += 10;
    if (!reason) reason = 'Hidden gem with high local score';
  }

  // New city exploration (prefer cities not yet visited)
  const spotCity = getRecommendationCity(spot);
  if (spotCity && !visitedCities.includes(spotCity.toLowerCase())) {
    score += 5;
    if (!reason) reason = `Discover ${spotCity}`;
  }

  // Default reason
  if (!reason) {
    reason = 'Recommended for you';
  }

  return { score, reason };
}

function getLocalizedValue(field: LocalizedField): string {
  if (!field) return '';
  if (typeof field === 'string') return field;
  return field.en || Object.values(field)[0] || '';
}

function getRecommendationCity(
  spot: Pick<Spot, 'name' | 'address' | 'lat' | 'lng'>
): string | null {
  return inferSpotContextCity({
    name: spot.name,
    address: spot.address,
    lat: spot.lat,
    lng: spot.lng,
  });
}

function normalizeRecommendationSpot(
  spot: RawRecommendationSpot,
  recommendationScore: number,
  reason: string
): RecommendedSpot {
  const { lat, lng } = getSpotCoordinateValues(spot.location);
  const photos = normalizeStoredSpotPhotoUrls(spot.photos, 900);
  const photoSummary = summarizeSpotPhotos(photos);

  return {
    id: spot.id,
    name: getLocalizedValue(spot.name),
    description: getLocalizedValue(spot.description),
    address: getLocalizedValue(spot.address),
    category: spot.category || 'Uncategorized',
    subcategories: spot.subcategories || [],
    localley_score: spot.localley_score || 3,
    location: spot.location,
    lat,
    lng,
    photos,
    hasRealPhoto: photoSummary.hasRealPhoto,
    verified: spot.verified || false,
    trending_score: spot.trending_score || 0,
    recommendationScore,
    reason,
  };
}

/**
 * Get personalized spot recommendations for a user
 *
 * @param userId - Clerk user ID
 * @param limit - Number of recommendations to return (default: 10)
 * @returns Array of recommended spots with scores and reasons
 */
export async function getRecommendations(
  userId: string,
  limit: number = 10
): Promise<RecommendedSpot[]> {
  const supabase = createSupabaseAdmin();

  try {
    // 1. Fetch user's itinerary history
    const { data: itineraries, error: itinerariesError } = await supabase
      .from('itineraries')
      .select('id, city, activities, created_at')
      .eq('clerk_user_id', userId)
      .order('created_at', { ascending: false })
      .limit(10);

    if (itinerariesError) {
      console.error('Error fetching itineraries:', itinerariesError);
      return [];
    }

    // If user has no itineraries, return trending/top spots
    if (!itineraries || itineraries.length === 0) {
      return getDefaultRecommendations(limit);
    }

    // 2. Calculate user preferences
    const categoryPreferences = calculateCategoryPreferences(itineraries);
    const visitedCities = getVisitedCities(itineraries);

    // 3. Fetch all available spots
    let spotsQuery = supabase
      .from('spots')
      .select('*')
      .gte('localley_score', 3); // Only recommend decent spots

    spotsQuery = applyPublicSpotVisibilityFilters(spotsQuery)
      .limit(200); // Limit to prevent too much data

    const { data: spots, error: spotsError } = await spotsQuery;

    if (spotsError || !spots) {
      console.error('Error fetching spots:', spotsError);
      return [];
    }

    // 4. Score each spot based on preferences
    const scoredSpots: RecommendedSpot[] = (spots as RawRecommendationSpot[])
    .filter((spot) => shouldShowPublicSpot(spot))
    .map((spot) => {
      const { score, reason } = matchesPreferences(
        normalizeRecommendationSpot(spot, 0, ''),
        categoryPreferences,
        visitedCities
      );

      return normalizeRecommendationSpot(spot, score, reason);
    });

    // 5. Sort by recommendation score and return top N
    const recommendations = scoredSpots
      .sort((a, b) => b.recommendationScore - a.recommendationScore)
      .slice(0, limit);

    return recommendations;
  } catch (error) {
    console.error('Error generating recommendations:', error);
    return [];
  }
}

/**
 * Get default recommendations for new users or when personalization fails
 */
async function getDefaultRecommendations(limit: number = 10): Promise<RecommendedSpot[]> {
  const supabase = createSupabaseAdmin();

  try {
    // Return highest-rated, trending spots
    let spotsQuery = supabase
      .from('spots')
      .select('*')
      .gte('localley_score', 5) // Only legendary and hidden gems
      .order('localley_score', { ascending: false });

    spotsQuery = applyPublicSpotVisibilityFilters(spotsQuery)
      .limit(limit);

    const { data: spots, error } = await spotsQuery;

    if (error || !spots) {
      console.error('Error fetching default recommendations:', error);
      return [];
    }

    return (spots as RawRecommendationSpot[])
      .filter((spot) => shouldShowPublicSpot(spot))
      .map((spot) => normalizeRecommendationSpot(
        spot,
        (spot.localley_score || 3) * 10,
        'Popular hidden gem'
      ));
  } catch (error) {
    console.error('Error fetching default recommendations:', error);
    return [];
  }
}

/**
 * Get recommendations for a specific city
 * Useful for showing "More spots like this" on spot detail pages
 */
export async function getCityRecommendations(
  city: string,
  currentSpotId: string,
  limit: number = 6
): Promise<RecommendedSpot[]> {
  const supabase = createSupabaseAdmin();

  try {
    let spotsQuery = supabase
      .from('spots')
      .select('*')
      .ilike('address->>en', `%${city}%`)
      .neq('id', currentSpotId) // Exclude current spot
      .gte('localley_score', 4) // Only good spots
      .order('localley_score', { ascending: false });

    spotsQuery = applyPublicSpotVisibilityFilters(spotsQuery)
      .limit(limit);

    const { data: spots, error } = await spotsQuery;

    if (error || !spots) {
      return [];
    }

    return (spots as RawRecommendationSpot[])
      .filter((spot) => shouldShowPublicSpot(spot))
      .map((spot) => normalizeRecommendationSpot(
        spot,
        (spot.localley_score || 3) * 10,
        `More spots in ${city}`
      ));
  } catch (error) {
    console.error('Error fetching city recommendations:', error);
    return [];
  }
}
