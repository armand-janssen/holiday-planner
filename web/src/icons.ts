import type { PoiIcon, StayType, TravelMode } from "@holiday-planner/shared";
// By name only, never the whole set or the dynamic loader: only these end up in the app.
import {
  Anchor,
  Building2,
  Castle,
  ChevronDown,
  Church,
  Coffee,
  Croissant,
  Cross,
  Drama,
  FerrisWheel,
  Footprints,
  Fuel,
  ShoppingCart,
  ToyBrick,
  TrainFront,
  TreePine,
  TriangleAlert,
  Umbrella,
  WavesLadder,
  Wine,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BedDouble,
  CalendarDays,
  Car,
  Caravan,
  Check,
  CalendarOff,
  Circle,
  Hotel,
  Link2,
  LocateFixed,
  Luggage,
  House,
  ListChecks,
  GitCommitVertical,
  Info,
  Landmark,
  MapPin,
  Maximize,
  Milestone,
  Mountain,
  Navigation,
  Pencil,
  Plus,
  RefreshCw,
  Route,
  Search,
  Ship,
  ShoppingBag,
  SquareParking,
  Star,
  Tent,
  Timer,
  Trash2,
  User,
  UserPlus,
  UserRound,
  Users,
  Utensils,
  Van,
  X,
  type LucideIcon,
} from "lucide-react";
import type { TripTab } from "./trip-tabs.ts";

/** The sign in front of a `Notice` (layout.tsx). */
export const noticeIcon: LucideIcon = TriangleAlert;

/** The app's icons (Lucide), each chosen once here. */
export const actionIcons = {
  edit: Pencil,
  delete: Trash2,
  remove: Trash2,
  add: Plus,
  refresh: RefreshCw,
  close: X,
  search: Search,
  openInGoogleMaps: Navigation,
  wholeTrip: Maximize,
  showOnMap: LocateFixed,
  back: ArrowLeft,
  select: ListChecks,
  choose: ChevronDown,
  chooseOption: Check,
  compareDrives: Route,
  up: ArrowUp,
  down: ArrowDown,
} satisfies Record<string, LucideIcon>;

export const tabIcons: Record<TripTab, LucideIcon> = { timeline: GitCommitVertical, route: Route, stays: BedDouble, pois: MapPin, sharing: Users };

// Home and the stay types: the Lucide icon closest to the shape of each one's marker on the map (leaflet-map.tsx).
export const homeIcon: LucideIcon = House;
export const stayTypeIcons: Record<StayType, LucideIcon> = { camping: Tent, hotel: Hotel, bnb: BedDouble, other: Star };
// The icons a POI category can have: also what its marker on the map shows.
export const poiIcons: Record<PoiIcon, LucideIcon> = {
  museum: Landmark,
  castle: Castle,
  church: Church,
  town: Building2,
  theatre: Drama,
  nature: TreePine,
  walk: Footprints,
  viewpoint: Mountain,
  beach: Umbrella,
  swimming: WavesLadder,
  activity: FerrisWheel,
  playground: ToyBrick,
  restaurant: Utensils,
  cafe: Coffee,
  winery: Wine,
  bakery: Croissant,
  supermarket: ShoppingCart,
  shop: ShoppingBag,
  parking: SquareParking,
  fuel: Fuel,
  station: TrainFront,
  harbour: Anchor,
  campsite: Tent,
  hospital: Cross,
  other: Circle,
};

// Lucide has no camper: a van is the closest vehicle.
export const travelModeIcons: Record<TravelMode, LucideIcon> = { car: Car, caravan: Caravan, camper: Van };

// The sections of the trip, stay, POI and users pages: the tabs' own icons for those a tab names.
export const sectionIcons = {
  home: homeIcon,
  route: tabIcons.route,
  legs: Milestone,
  stays: tabIcons.stays,
  crossings: Ship,
  pois: tabIcons.pois,
  members: tabIcons.sharing,
  links: Link2,
  placeDetails: Info,
  reachability: Timer,
  days: CalendarDays,
  newUser: UserPlus,
} satisfies Record<string, LucideIcon>;

// The leading icon of a row whose item is not a kind of place (a stay or a POI has its type's or category's).
export const rowIcons = { leg: Milestone, crossing: Ship, member: UserRound, invite: Link2, trip: Luggage, user: User, day: CalendarDays, gap: CalendarOff } satisfies Record<string, LucideIcon>;
