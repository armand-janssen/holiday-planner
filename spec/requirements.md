# Holiday Planner – Requirements

## 1. Overview

A private (non-commercial) web app for planning holidays. The user creates a trip
from a start location to one or more stays (camping/hotel/b&b), adds points of interest (POIs),
plans them per day, and sees distances and travel times by car, bike and on foot on a map.

It is a multi-user app in which a household (and occasionally a friend) plans holidays together.
There are several holiday scenarios. Examples:
- Weekend trips: Berlin (journey by train is not planned in the app; the trip starts at the stay)
- City trips: Strasbourg by car
- Long holiday by car / caravan / camper where multiple stay locations are visited: a tour in Sweden

The app is used for planning at home and during the holiday itself, mostly on a phone (iOS).

## 2. Goal
A user should be able to plan their trip by creating stays (hotel, camping etc.) and
points of interest (museum, other city, village, winery etc.), and by assigning POIs to days.

## 3. Scope

### 3.1 In scope (v1)
- Create and manage trips with an optional home location and an ordered list of stays
- Options: several places for the same stay, one of them chosen
- Stays without dates: places kept in the trip that are not part of its journey
- Crossings: a boat (or a car train) between two harbours as a step of the trip
- Travel mode per trip: car, caravan or camper
- Add POIs manually (search, click on map, paste coordinates)
- Place details from OpenStreetMap and Wikidata (description, website, opening hours) for places found by search
- Calculate distance and travel time between places on location (car, bike, foot)
- Reachability areas (isochrones) around a stay
- Day planning: assign POIs to specific days
- Show trip, stays, POIs and routes on a map
- Open a location in Google Maps (the app on a phone)
- User accounts / multi-user, with invitation links
- Multi-language UI (Dutch and English), light and dark mode, holiday themes

### 3.2 Out of scope (v1)
- Train travel and public transport (routing and travel times)
- Automatic POI suggestions (planned for later, see section 11)
- Bookings, payments, weather
- Looking up ferries, timetables or prices; sailing times and sea distances
- Options of a stay with dates of their own, and options made of several stays (two nights here and two
  there, against four nights elsewhere)
- Asking a campsite or a booking site about availability or prices, and a date until which cancelling is
  free (it goes in the notes)
- Other currencies, a total of what the trip costs, and prices of POIs and crossings
- Turning an existing stay or POI into an option of another stay, or moving an option
- Options for home, crossings and POIs
- Options that are not chosen on the trip's map, and their place card or photo without choosing them
- Voting on options, or who prefers what
- A list of places over all trips
- Of a stay without dates: turning it into an option of another stay or an option into a stay, one date only, a number
  of nights, a month or a season, an order of one's own, and drives or distances to it, also on request
- Crossings without dates
- Offline use (see section 11)
- Mobile app (responsive web only)

## 4. Functional requirements

### 4.1 Trips
- FR-01: The user can create, edit and delete a trip (name, start date, end date).
  Choosing a start date sets an empty or earlier end date to the start date, so the end
  date's calendar opens in that month; a later end date is left alone. The end date field
  does not offer dates before the start date.
- FR-02: Each trip has an optional home location, set per trip. Without a home location
  the trip starts at the first stay or crossing (e.g. when travelling there by train) and no
  home legs are calculated. Setting home is offered on the trip page itself; changing and
  removing it in edit mode only (FR-80).
- FR-03: A trip contains stays, ordered by arrival date, and crossings (FR-08). A new trip starts
  without either. Stays without dates (FR-04) come after those with dates, in the order they were added; a change or
  another choice of option does not move them.
- FR-04: A stay has a type (camping, hotel, b&b, other), a location, arrival date and departure date, and
  optionally a price, notes, a website and an availability (FR-09).
  A stay has both dates or neither; the database guards that. A stay without dates (Dutch: "zonder datum") is a place kept
  before it is known when, or whether, the trip goes there. It is a stay in every other way, with options, a page and the
  same permissions, and a trip can have any number of them. It is no step of the journey: it is not in the legs and their total,
  the timeline, the strips and their text, the route tool, the date rules of FR-07 and FR-08, the dates a new stay or crossing
  starts with, the comparison of drives, or the distances to POIs. The routing service is asked nothing for it, except
  for its reachability area (FR-26) when the user asks for that.
  The form of a stay has the choice "No dates yet": off at first for a new stay, also when opened from a gap of the timeline
  (FR-83), and for one with dates, on for one without. While it is on, the date fields are hidden and the stay is saved without
  dates; taken off, the dates that were in the form come back, and a stay that had none starts with those of a new stay (FR-07).
  So a stay gets its dates later, by the rules of FR-07 and FR-08, and is then an ordinary stay with the same page, options,
  photo and POIs; when the dates are refused it stays without. Or its dates are taken away, and its nights are free again. Then
  its POIs stay assigned and lose their day and order (FR-50). The form of an option on its own (FR-09) has neither dates nor the choice.
  It is on the trip's map with a marker of its own (FR-30), and POIs can be assigned to it (FR-12).
- FR-05: The user can add, edit and remove stays, give them dates later or take these away (FR-04), and the options of a stay (FR-09). The order follows the
  arrival dates, with the stays without dates (FR-04) last; there is no separate manual reorder. The confirmation for removing a stay says how many
  POIs lose their stay and how many other options go with it.
- FR-07: Stays must fall within the trip's start and end date and may not overlap
  (a stay may start on the day the previous one ends). Gaps between stays are allowed.
  The arrival and departure fields only offer dates within the trip: a stay needs a night,
  so the arrival up to the day before the trip's end, and the departure only dates after
  the arrival. A new stay, and one without dates that gets them (FR-04), starts with its arrival on the departure date of the trip's last
  stay, else on the trip's start date; when a crossing (FR-08) departs on that day, on the day it
  arrives, and so on along each crossing that departs on the day the one before arrives. It starts
  without an arrival when that leaves no night before the trip's end. Choosing an arrival sets an empty or earlier departure to
  the day after, but never beyond the trip's end; a later departure is left alone. A date
  typed outside these limits is still sent, and the API's check above gives the message.
  Stays and crossings (FR-08) follow one rule: two steps conflict when each starts before the other
  ends, compared by date, so a night belongs to one step only. A stay in a night on board or around a
  crossing is refused with its own message, and so are trip dates that leave a stay or a crossing outside.
  Stays without dates (FR-04) are not looked at by any of these rules.
- FR-08: A trip can have crossings (Dutch: "overtocht"): a boat, or a car train, from a departure
  harbour to an arrival harbour. A crossing is a step of the journey, not a kind of stay. Each
  harbour has what a stay's place has (name, coordinates, OpenStreetMap reference, address, Google
  Maps text). It has a departure and an arrival date, the arrival on the same day or later, both
  within the trip's dates, and optionally a departure and an arrival time: local at each harbour, hours
  and minutes, shown as typed in 24 hours. Nothing is calculated from the times, and an arrival
  time before the departure time on one date is accepted: the harbours can be in different time zones.
  By the rule of FR-07 a crossing within one day may be on a day a stay starts or ends and between
  stays, not in the middle of a stay; a trip can have several crossings, also on one day. The
  API checks the rule while it holds the trip, so two saves at the same moment cannot both take a night.
  Crossings are in the order of the journey: by departure date, then arrival date; within the same
  days by departure time, those without one last, then in the order they were added.
  The form has two steps with the place picker: the departure harbour (Next, Cancel), then the arrival
  harbour with the dates and times (Save, Back, Cancel). Going back and forth keeps both harbours,
  the dates and the times as filled in, not a search that led to no choice; nothing is saved before
  Save. A refusal of the departure harbour opens the first step again with its message, every other one
  shows in the second. The date fields offer the trip's days, the arrival none before the departure;
  choosing a departure sets an empty or earlier arrival to the day after, or the same day when
  that is beyond the trip's end. A new crossing departs on the day the journey's last stay or
  crossing ends, else on the trip's start date; opened from a gap of the timeline (FR-83), on the
  gap's first day. Its arrival follows in the same way.
  A crossing has a page of its own (FR-80), where whoever may edit the trip can change everything of
  it and remove it. Changing it opens the same form with everything filled in; only what the user
  changed changes, so a harbour left alone keeps its location, address, OpenStreetMap reference and Google
  Maps text. The date rule applies as for a new one, and a crossing does not conflict with itself.
- FR-09: The place of a stay is an option (Dutch: "optie") of that stay. The stay is the period: its
  trip, its dates, its POIs and their day plan. The option is the place: its type, its place (name,
  coordinates, OpenStreetMap reference, address, Google Maps text) and its example photo (FR-19).
  A stay has 1 to 10 options, all for its dates, and exactly one is the chosen one: the database refuses a stay
  without a chosen option or with two. The first is the chosen one, until another is chosen. Everything that uses a stay's place, name or
  type uses the chosen option's. The dates of the
  stay go for all its options, so FR-07 and FR-08 know stays only. An option goes with its stay.
  Whoever may edit the trip chooses another option with one click, in its row or in its popup on the map of the
  stay's page (FR-30). Then the legs and total, the maps, the names, the travel times and distances to the POIs, the
  reachability, the place card and the picture are those of that option; the POIs keep their stay, day and order, the
  dates and the page's address stay, and an option chosen again is as it was, its example photo included. It is all or
  nothing: of two people who choose at the same moment the last one wins, and choosing the chosen one changes nothing.
  A form, and an example photo being chosen or removed, is for the option it was opened for, also when someone chose another
  meanwhile (the dates in the stay's form go to the stay); when that option is gone it is "not found" and nothing changes.
  Whoever may edit the trip adds an option on the stay's page, changes each and removes each but the chosen one,
  after a confirmation that names it. The options keep the order in which they were added. Adding and changing
  one use the stay's form without dates; the chosen one is changed in the stay's form itself. The API does each, choosing too,
  while it holds the trip, so two people at the same moment cannot pass the limit. For an option that is not
  chosen nothing is asked of outside services: no details, picture, route or travel time; only comparing the drives, which
  the user asks for, takes routes (FR-28).
  An option also has, all optional and filled in with its form:
  - a price: what it costs for the whole stay, all nights and everyone together, in euros, from 0 to
    99,999.99. In the form one comma or point is the decimal sign, with one or two digits after it, and spaces
    around it are ignored; anything else, a sign for thousands or a euro sign included, gets a message at the
    field that shows how to write it, and nothing is saved. The form shows a stored price in that same way, with the
    decimal sign of the user's language and whole euros without decimals. Changing the dates leaves the price as
    it is; the form says that it is for the whole stay. The page shows it in the way of the user's language, with
    the price per night next to it, rounded to whole cents, half a cent up; of a stay without dates (FR-04) the
    price only. 0 is a price, empty is none
  - notes and a website (`url`), with the rules and limits of a POI's (FR-11); the website can also be taken
    over from the place card (FR-17)
  - an availability: asked, available, full or booked (Dutch: aangevraagd, beschikbaar, vol, geboekt), set by
    hand and stored as a code. It changes nothing by itself; when the chosen option is full the stay's page
    shows a notice, in words (without dates it does not speak of nights), and so it does when an option that is not chosen is booked and the chosen one is not
  The stay's page shows what is filled in to everyone who may see the trip: price and availability as chips, the
  notes with their line breaks, the website as a link. With one option they are with the stay's facts and nothing
  is said about options; with more they are in the row of each option (FR-81).
  On the timeline (FR-83) and the Stays tab (FR-80) each stay shows, to everyone who sees the trip, a chip with the
  availability of its chosen option when it has one, and with two or more options a chip with their number. There the
  chip "full" has a warning sign and is the notice itself; that another option is booked and the chosen one is not is a
  short notice under the chips. The trip's map, the strips and the trip list show nothing about options.
- FR-06: Each trip has a travel mode for the legs between home, stays and crossings: car, caravan or camper.
  Caravan and camper use the car route and its distance. Each has a highest average speed (settings,
  defaults: caravan 80 km/h, camper 100 km/h): a leg takes the larger of the car's time and its distance
  divided by that speed. The list of legs and the timeline say in words for which travel mode the times
  are, and that they are estimates without traffic.

### 4.2 Points of interest
- FR-10: The user can add a POI to a trip by:
  - a) searching by name or address (autocomplete)
  - b) clicking a location on the map
  - c) pasting coordinates (e.g. "52.3600, 4.8852")
- FR-11: A POI has a name, category, coordinates, optional url and optional notes. The categories are
  in the database, the same for everyone and every trip, and an admin manages them (FR-66). At the start, in their order: museum, sight, town or village,
  nature, viewpoint, beach, activity, restaurant, café, winery, supermarket, shop, parking and, last,
  other. Each has a name in Dutch and in English (NFR-11), an icon out of a fixed set in the app (it is
  larger than what the categories use), and English words for the search of FR-19. The form offers them
  in their order, and a new POI starts with the first. A disabled one is not offered, except in the form of a POI
  that has it.
- FR-12: A POI belongs to a trip and can be assigned to a stay. Several can be assigned to one stay,
  or to none, at once: on the POIs tab (FR-42) someone who may edit the trip chooses "Select", when it
  has POIs and a stay. Each POI then has a checkbox, which a tap on its row also changes, and each group
  one for all its POIs, which shows when only a part is selected. With a filter (FR-43) a group's checkbox is about the
  POIs that show; what the filter hides stays selected and is assigned too. A bar that stays in view has the
  number selected, and how many of them are hidden, the choice of a stay (in the order of FR-03) or "Not assigned to a stay", "Assign" and
  "Cancel". It is all or nothing: when one of the POIs or the stay is gone, nothing changes, a message
  says so and the selection is kept. A POI that gets another stay loses its day (FR-50), as when its stay
  is changed in its own form; one that has that stay already keeps its day and place. Afterwards a
  message says how many POIs went where. No travel time is asked for: that waits for the stay's page (FR-22).
- FR-13: The user can edit, move (drag marker) and delete a POI.
- FR-14: When placing a stay, a POI or home by map click, the app suggests a name from the address
  there (reverse geocoding). For a stay, a harbour of a crossing and a POI the same lookup fills in the address (FR-36).
- FR-15: A stay or POI whose place is chosen from the search keeps the reference to the
  OpenStreetMap object it was found as (node, way or relation, and its id). A place made by a
  map click, by pasted coordinates or by dragging its marker has none; moving a place that way
  removes the reference. Places saved without one keep working. A stay, POI or home saved without
  moving its place keeps its exact location. With the reference, and only with
  it, the place also keeps the text Google Maps looks it up by (FR-35), when the search knew its city.
- FR-16: The page of a stay and of a POI with such a reference shows a place card with what
  OpenStreetMap and Wikidata know about it: a short description (in the user's language when
  there is one, else English), the website and the opening hours as OpenStreetMap writes them,
  and a line saying the data comes from OpenStreetMap and Wikidata. The website is a link only
  when it is an `http` or `https` address; all texts are shown as text. A place without details,
  or a service that fails or is slow, shows no card and no error, and saving a place never waits
  for or fails on its details.
- FR-17: Someone who may edit the trip can refresh a place's details (fetched anew once they are
  10 minutes old; a newer refresh shows them as they are), and use the card's website ("use this
  website") as the url of the POI, or of the stay's option (FR-09); that is offered only when the two differ.
  On a stay both are for the option the card was shown for, also when another was chosen in the meantime; when that
  option is gone the card says so and nothing changes. Using the website of a stay changes nothing else: what
  someone else changed about the option or the dates after the page was opened stays. Nothing is filled in by itself.
- FR-18: The place card also shows the place's picture, taken from Wikimedia Commons through the
  picture (P18) of its Wikidata item, with a meaningful alt text and its credit under it: the
  author, the licence (a link when Commons gives its address) and a link to the file's page on
  Commons. A picture whose author or licence cannot be read is not used. The picture is stored on
  the server and served by the app to whoever may view the trip; the browser never contacts
  Wikimedia. A place with a picture but no other details still shows the card. The picture is
  fetched with the details and replaced by their refresh; removing the place or its trip, or
  moving the place elsewhere, removes the picture when no other place has it; every option of a stay
  counts as such a place, chosen or not (FR-09), but nothing is fetched for one that is not chosen. A place without a
  picture, a failing download or a full disk shows the card without a picture and never fails
  viewing or saving a place.
- FR-19: A stay or POI without a picture of its own (FR-18) can get an example photo from Pixabay,
  on request only: someone who may edit the trip presses "find an example photo", which opens a
  chooser with up to 9 photos for the category's search words (FR-11; a category without any: its English name) or the stay type in English plus the town at the place
  (asked of the geocoder at its coordinates, in English, at most 2 seconds; never taken from the
  place's name; without a town those words alone, and "travel" for "other" without a town), a
  field for other words (searched in the UI language) and a
  search button, and the line that the photos are from Pixabay. Choosing one stores it; the place
  then shows it labelled "Example photo: {photographer} / Pixabay", with a link to its page on
  Pixabay (only an `https://pixabay.com/` address). Who may edit can choose another or remove it; a
  reader sees it. A real picture comes first: while the place has one, the example photo is
  neither shown nor offered (it is kept, and shows again if the real picture goes). Removing the
  place or its trip removes its example photo. The photo of a stay belongs to the option it was chosen for
  (FR-09), also when another is chosen while it is downloaded, shows while that option is the chosen one, and goes when that option goes. The browser never contacts Pixabay: the thumbnails
  come in the app's answer and the chosen photo is served by the app; the browser sends back only
  the photo's id. Without `PIXABAY_API_KEY` the feature is off and the button is not shown (a photo
  chosen before is still shown and can be removed). No result, a time-out, too many requests or
  any other failure is one line in the chooser and never fails viewing or saving a place. A choice
  whose answer does not arrive may still have been stored: the chooser then reads the place's
  example photo once, and the place shows it when there is one. A photo whose file cannot be loaded (such as
  one missing after a restore) is left out, and who may edit reads that it cannot be shown and can
  choose another or remove it.

### 4.3 Routing and travel times
- FR-20: If the trip has a home location, the app calculates the routes
  home → first stay with dates (FR-04) or crossing (FR-08) and last stay with dates or crossing → home.
- FR-21: The app calculates the route between consecutive stays and crossings, in the order of the
  journey, which has only stays with dates (FR-04): stays and crossings together by start date, then end date, so a crossing within one day
  comes after the stay that ends that day and before the one that starts; crossings within the same
  days in the order of FR-08. A route goes to a crossing's departure harbour and on from its arrival
  harbour. The crossing itself is no leg: the routing service is never asked for it, and it is in
  no distance or travel time. Without a home the journey runs from its first to its last step; a
  trip with crossings and no stays has legs too.
- FR-22: For each stay, the app shows distance (km) and travel time to its assigned POIs
  for car, bike and walking. A stay without dates (FR-04) has none: its page lists its POIs by name, without a choice of mode or
  order, and neither the page nor a POI's popup asks for travel times.
  A POI more than 10 km from the stay by car gets no walking result, and one more than
  40 km no cycling result: the routing service is not asked for them, also when a result
  is cached, and the app shows "Too far to walk" or "Too far to cycle" instead. Both limits
  are settings (`MAX_WALKING_CAR_KM`, `MAX_CYCLING_CAR_KM`). Without a car distance (the
  routing service is unavailable, or there is no car route) walking and cycling are
  calculated as usual.
- FR-23: For unassigned POIs, the app shows the straight-line distance from each stay with dates in
  the trip (no routing call), and one line above their list says that these distances are in a straight line. Real travel times are calculated only on request (FR-24).
- FR-24: The user can calculate a route between any two places (e.g. parking → museum)
  for a chosen mode (car, bike, foot): home, the stays with
  dates, the harbours of the crossings (FR-08) and the POIs.
- FR-25: Distances are shown in km (1 decimal), durations in hours and minutes.
- FR-26: Show a reachability area around a stay
  (e.g. "within 20 min by bike") using isochrones.
- FR-27: When the routing service is unavailable or its daily limit is reached, the app
  shows the results it has cached and a clear message that other results are
  temporarily unavailable; the rest of the app keeps working.
- FR-28: On the page of a stay with two or more options (FR-09) whoever may see the trip, a reader included, can compare
  their drives with the button "Compare drives". Each option gets the distance and travel time from the step before and to
  the step after, those of the journey (FR-21): another stay with its chosen option, the harbour a crossing arrives at (before) or departs from (after), or home. The travel
  time is that of the trip's travel mode, as for a leg (FR-06). Each option but the chosen one also gets the difference with the chosen one, in
  distance and in time, over both sides together. They show in each option's own row, whose place and order do not
  change: the row has the lines from the start, with a dash until the drives are asked for. A side without a step is left out, and without
  a step on either side a sentence says so in place of the button. A drive without a route, or one that is unavailable,
  says so as a leg does; then the others still show, with a dash for the difference that needs it.
  Nothing is asked of the routing service until the button is pressed. The drives come from the cache of the legs (NFR-04) and
  count for the user's share as legs do (NFR-05); those of the chosen option are asked for first, then those of the others in their order.
  When some are unavailable a message says to try again in a minute, and pressing again asks only for what is missing.
  What the comparison is doing and that it is there is said in words, which a screen reader hears.
  A stay without dates (FR-04) has no drives to compare: no button, and no sentence about it.

### 4.4 Map
- FR-30: Show home, stays and POIs as markers with distinct icons per type/category, and both harbours
  of a crossing (FR-08) as markers with a ship, also on the crossing's own page. A POI's marker is a sign with
  the icon its category has in the lists (FR-11) on it, so categories are told apart by shape, not by colour.
  The map of a stay's page also shows the stay's other options (FR-09), all in view: each the shape of its type, smaller, in a
  round white sign, so it is told from the chosen one by more than its colour, with its name in the popup and, for who may
  edit the trip, "Choose". The trip's map shows the chosen option only.
  A stay without dates (FR-04) has that smaller marker in a round sign on the trip's map, so it is told from the stays that are planned;
  on its own page the chosen option has the normal marker. No route goes to it.
- FR-31: Show routes as lines on the map; the selected route is highlighted. A crossing is a straight dashed
  line between its harbours, told from a route by more than its colour; it cannot be selected.
- FR-32: Clicking a marker shows details (name, category, notes, travel times); of a harbour its name as the link to the
  crossing's page (no link on that page itself), its date, and its time when known; of a stay without dates (FR-04), on the trip's map, also "Without dates".
  A POI assigned to such a stay has no travel times there, nor a place for them.
- FR-33: The map can zoom to the full trip, harbours and stays without dates (FR-04) included, or to a single stay. A crossing chosen to be shown on
  the map has both harbours in view, with the popup of its departure harbour open. A stay or POI chosen that way (from
  the timeline, FR-83, or its row on the Stays or POIs tab, FR-80 and FR-42) is zoomed in on, with its marker in the middle
  (lower where its popup needs the room) and its popup open; a map that is already closer keeps its zoom. One place is
  chosen at a time, and choosing it again shows it again.
- FR-34: OpenStreetMap attribution is always visible.
- FR-35: Every place (home, stay, harbour of a crossing, POI) has an "Open in Google Maps" action that shows
  that place in Google Maps (the app on a phone), without a route to it, via the Google Maps
  URL scheme `https://www.google.com/maps/search/?api=1&query=...` (no API key). A stay, harbour or POI
  chosen from the search is looked up by its name and address as found (`Rijksmuseum, Museumstraat 1,
  1071 XX Amsterdam, Netherlands`, saying nothing twice), so Google shows the place itself with its
  card. That text is separate from the user's own name and address: changing those does not change
  the link. Every other place is shown at its coordinates (`<lat>,<lon>`): home, a place made by a map
  click, pasted coordinates or a dragged marker, one found without a known city, and one saved
  before the text was kept. Google searches by text, so it can still pick another place.
- FR-36: A stay, a harbour of a crossing (FR-08) and a POI have an optional address, which the user can type, change and empty.
  Choosing the place from the search fills it in with the street and house number, postcode and
  city, and country, as far as known; so does a map click, with the address there. Moving the
  place replaces the address, or empties it when none is looked up (pasted coordinates, a dragged
  marker, a lookup that finds nothing or fails); only an address the user typed in the open form
  stays, until a search result is chosen: that always brings its own address, or none. The page of the stay, crossing or POI shows the address to
  everyone who may view the trip, with a "Copy address" button that says whether it worked, also
  to a screen reader; without an address there is neither. Home has no address.

### 4.5 Overview
- FR-40: A trip overview lists all legs with distance and duration and the total trip distance: the
  drives only, a crossing is not in the list or the total. A trip with only stays without dates (FR-04) and no crossings has no legs.
- FR-41: A stay overview lists its POIs, sortable by distance or travel time; of a stay without dates (FR-04) by name only.
- FR-42: The trip's POIs tab lists every POI of the trip, grouped per stay. Each stay that has POIs
  is a group, in the order of FR-03, with its name as the link to its page and its dates, or "Without dates"; the POIs without
  a stay are the last group, there only when there are any. Each POI shows its category's icon, its
  name as the link to its page, its category, its "show on map" button (FR-80), its link to Google Maps, and its day when it has one
  (FR-50); one without a stay also its distances of FR-23. Within a stay the POIs are by day in the
  day's order (FR-51), then those without a day. Each group has a heading and a list with a name.
  Opening the tab asks no outside service anything.
- FR-43: From 6 POIs in the trip the POIs tab has a search field and filters above its list, and from 6 stays
  so has the Stays tab; a shorter list has neither. Everyone who sees the trip can use them. The search finds
  parts of the name, the address and the notes: capitals and accents make no difference
  ("goteborg" finds "Göteborg", "tromso" finds "Tromsø"), and of several words each must be found, wherever.
  A stay is found by any of its options (FR-09), chosen or not; of several words each must be found in the same option. A
  stay found only by options that are not chosen names the one that matches, the first one added when several do ("also: Camping B").
  POIs are filtered by category (one or more, of those the trip's POIs have, disabled ones too) and by stay (all, one, or "Not
  assigned to a stay"), stays by the type of their chosen option (one or more, of those the trip's stays have). The list shows, while
  typing, what matches the search and all filters; a group without a match is hidden, and without any match a
  message says so, not the one of an empty trip. While something is typed or chosen it says how many match ("8 of 43 POIs"),
  to a screen reader once the typing stops, and one button clears the search and all filters. A chosen category,
  type or stay that is gone from the trip no longer filters. On the Stays tab all of this, the 6 stays, the count and the types
  included, is about the stays with and without dates (FR-04) together. The filter of POIs by stay offers both too. The search and filters are kept
  while another tab is open and are gone when the trip is opened again. They ask the API and outside services nothing, and
  leave the map, the timeline and the crossings as they are.

### 4.6 Day planning
- FR-50: A POI assigned to a stay can be assigned to a specific day within that stay's
  arrival–departure range. Day planning has no clock times. A POI of a stay without dates (FR-04) cannot have a day.
  When other dates of a stay, or taking them away, leave POIs without their day, a confirmation says first how many; they stay assigned.
  The same dates given again do not bring their days back.
- FR-51: POIs within a day have an order the user can change.
- FR-52: A day overview lists the POIs of that day in order; POIs of the stay without a day
  are listed separately. A stay without dates (FR-04) has no day overview.

### 4.7 Users and sharing
- FR-60: A user logs in with a username and password and sees only the trips they own
  or are a member of.
- FR-64: There is no public sign-up. Accounts are created through an invitation link
  (FR-62) or by an admin. The first admin account is created from values in `.env`.
- FR-65: An admin can list users, create a user, reset a user's password and
  deactivate a user. A forgotten password is reset by an admin (the app sends no e-mail).
  An admin changes their own password on the profile page only, with the current password:
  the user administration refuses it. Deactivating a user revokes every open invitation link
  they made (FR-61); removing a user's admin flag revokes the open links they made on trips
  they do not own. Reactivating the user or making them an admin again opens none of them.
- FR-66: An admin manages the categories of POIs (FR-11), for everyone, on the page "Categories" in the menu, which
  only admins see. It lists them in their order, each with its icon, both names, how many POIs have it (never whose trips
  those are in) and whether it is disabled. An admin can
  - add one, which comes before "other": a name in Dutch and one in English (both required, at most 40 characters, no
    control characters, and different from the other categories in that language: capitals and extra spaces make no
    difference), an icon out of the app's fixed set, and optionally English words for the search of FR-19 (at most
    40 characters; without them the English name is used);
  - change all of these: every POI with that category shows it;
  - move it up or down in the order;
  - disable it, in use or not, and enable it again. The POIs that have a disabled category keep it, with its name and
    icon everywhere, also when something else of the POI is changed; no other POI can get it;
  - delete it when no POI has it, after a confirmation. One in use can only be disabled.

  "Other" is always there and always last: it can get other names and another icon, but cannot be disabled, moved or
  deleted, and has no search words. No change of an admin, nor two at the same time, leaves a POI without a category.
- FR-67: An admin sees what is new in the app on the page "What's new" (`/changelog`) in the menu, which only admins
  see; others are answered as on the status page (NFR-30). It lists the new functionality newest first, in the user's
  language: per day, each with the short git hash of its commit and a short description for a user, without references to
  tickets or pull requests. The page names the version that runs and marks the newest entry in it. The entries are written by
  hand in `changelog.json` in the root of the repository, one per line, in Dutch and English. An entry without hash and
  date gets those of the commit that added its line when GitHub Actions builds the images; an entry that is corrected later
  gets by hand the ones it had. In a local build an entry without them is shown as "not published yet".
- FR-61: The owner of a trip can create an invitation link with edit or view permission
  and share it themselves (e.g. via WhatsApp). The app sends no e-mail. A link is valid
  for 7 days and can be used by several people until it expires or is revoked; it is also
  revoked when its maker is deactivated or loses the right to share the trip (FR-65).
- FR-62: Opening an invitation link lets the invitee create an account (or log in) and
  adds them to the trip with the permission of the link.
- FR-63: The owner can change or revoke a member's permission and revoke an invitation link.
  Removing a member also revokes the trip's open invitation links.

### 4.8 Profile and preferences
- FR-70: The UI is available in Dutch and English. Only the UI is translated;
  user-entered content (names, notes) is shown as entered.
- FR-71: The UI has a light mode and a dark mode.
- FR-72: The user can switch language (Dutch, English, follow device) and mode
  (light, dark, follow device) on the profile page.
  Both preferences are stored per user and applied on every device after login.
- FR-73: Until the user has set a preference (and on the login and invitation pages),
  the app follows the language and light/dark setting of the phone or browser;
  the language falls back to English if it is neither Dutch nor English.
- FR-74: The user can choose a theme on the profile page: default, beach, forest, mountains,
  sunset, camping, river, desert, coast, vineyard, safari, city (city trip), winter, night, roadtrip
  (road trip) or aurora (northern lights). A theme is a whole look: its colours (Chakra UI theme tokens,
  for light and for dark mode), one accent font for headings (with a heading scale in the theme's
  definition where that font's lowercase letters are small, camping and vineyard: every heading
  that much larger, so it reads as large as in the other themes; body text and fields keep their
  size), the corner radius, the shape and
  style of buttons, the style of surfaces (cards) and the page's background. The shape of a button
  (`pill`, `rounded` or `square`), the style of the secondary buttons (`outline`: an edge; `soft`: the
  same edge around a fill of the accent's subtle colour), the background (`plain`, `gradient` or
  `pattern`, its colours theme tokens; a pattern's motif `dots`, `contours` or `canvas`) and the
  surface (`shadow`, `border` or `tint`) are codes in the theme's definition. Backgrounds are made in
  CSS only, nothing is downloaded for them; a gradient is one screen high and ends in the colour that
  fills the rest of a longer page, so it shows no band. A card has a colour of its own, apart from
  the page's colours, also in dark mode. A selected row (a leg) is marked by a bar at its start, bold
  text and a fill from the theme's own palette (in the default theme a neutral grey in light mode and
  black in dark mode), apart from the card and from the chips on it, with its text and icon at AA
  contrast on it; it keeps that fill under the pointer.
  A theme also has an action label style, `icon` or `icon-text`: whether a row action (an action
  that belongs to one item of a list or card: edit, delete, remove, refresh, open in Google Maps)
  shows its icon alone or its icon and its text. An icon-only action is a button of the one button
  size, square, named for a screen reader by the same text it shows in the other style, with that
  text as a tooltip on hover and on keyboard focus. A row action that is a link (open in Google
  Maps) stays a link but has the frame of the row's buttons, in both styles. In a list (stays, POIs, a stay's
  POIs) "open in Google Maps" is the icon alone in every theme, at the right edge of the row and level with the
  name, so these buttons are exactly under each other; its frame and icon have neutral colours there, quieter than
  the name. "Show on map" on the Stays and POIs tabs is a button with that same look, in a column of its own before it.
  A main action and a form's buttons always show
  their text, and every action without an icon its text in every theme. The icons are Lucide's,
  bundled with the app: for edit, delete, remove, add, refresh, close, search, open in Google Maps,
  whole trip, back and the tabs of the trip page (next to their text, or above it where the tabs do not
  fit next to each other that way, as on a phone), and in lists for each kind of
  place (home and each stay type: the icon closest to its marker's shape; a POI: its category's
  icon, which its marker shows too) and each travel mode; each is chosen once, in one module.
  The look reaches every screen through the shared components and Chakra UI's tokens and recipes,
  never set per screen; the surface style and the action label style through the theme the page's
  layout gives the provider, so the server's first HTML already has them. Spacing and page structure are the same in every theme,
  every theme has a light and a dark version, and the light/dark choice stays separate. The default
  theme has a rounded, ordered look: rounded surfaces with a light shadow on a softly tinted page,
  pill-shaped buttons and one filled main action per screen. Each other theme has a look of its own:

  | Theme | Corners (l1/l2/l3) | Buttons | Labels | Surface | Background |
  |---|---|---|---|---|---|
  | default | sm/lg/xl | pill, outline | icon | shadow | gradient |
  | beach | md/xl/2xl | pill, soft | icon-text | shadow | gradient |
  | forest | sm/md/lg | rounded, outline | icon | border | pattern (dots) |
  | mountains | xs/sm/md | rounded, outline | icon | border | pattern (contours) |
  | sunset | sm/lg/2xl | pill, soft | icon-text | border | gradient |
  | camping | sm/md/xl | rounded, outline | icon-text | tint | pattern (canvas) |
  | river | md/lg/xl | rounded, soft | icon | shadow | gradient |
  | desert | none/xs/sm | square, outline | icon-text | tint | gradient |
  | coast | md/xl/2xl | pill, outline | icon | border | plain |
  | vineyard | sm/lg/xl | pill, soft | icon-text | tint | plain |
  | safari | sm/md/lg | pill, outline | icon | tint | pattern (dots) |
  | city | sm/md/lg | rounded, outline | icon-text | shadow | plain |
  | winter | md/lg/xl | rounded, soft | icon | tint | plain |
  | night | xs/sm/md | square, outline | icon | shadow | plain |
  | roadtrip | none/xs/sm | square, soft | icon-text | border | plain |
  | aurora | xs/sm/md | square, outline | icon | border | gradient |

  Each theme from coast on differs from every other theme in at least two of the button shape,
  background, surface and action label style.

  The app's header is a flat band above the page's background in every theme. Delete and remove
  are red in every theme, a red that differs clearly from the theme's accent (a colour difference
  ΔE of at least 25 in text and edge); every theme but the default uses a crimson for it. The choice is stored per user and applied on every device after
  login, without a flash of the default theme; a user who has not chosen gets the default theme, as
  do the login and invitation pages for a visitor who is not logged in. The fonts are free
  to use and served by the app itself; headings show the default font while one loads.
  Text and controls of every theme meet WCAG AA contrast in both modes, checked on the tokens:
  text (4.5:1) on the page's colours and on the surfaces, also on the tint of a `tint` surface;
  `fg` and `fg.muted` on the lightest and the darkest colour of the page's background; solid fills
  and focus rings (3:1); and the edges of fields, selects and outline and soft buttons (3:1) against the
  surfaces and the page. Between a surface and the page, and for a card's border, no ratio is
  required: they are decoration. To meet it, the default theme differs from Chakra UI's own colours
  in a few places: darker error text (red.700) and a darker grey focus ring (gray.500) in light mode,
  a darker edge for fields and grey and red outline buttons, and placeholder text in plain fg.muted
  (Chakra UI's is fg.muted at 80%) in every theme. The map has the theme's frame, its zoom buttons the theme's small corners, and keeps
  the light tiles in every theme, and its markers, lines and reachability area keep the same
  colours.

### 4.9 Layout
- FR-80: The trip page shows the trip's name, dates, travel mode and actions on top, with
  home and the map, and the rest of the trip in tabs: Timeline (FR-83), Route (the route tool
  and the legs), Stays, POIs (FR-42) and Sharing. On a phone the map is above the tabs; on a wide screen (from
  1024 px) the map is on the left and the tabs on the right, both filling the window's
  height without the page itself scrolling, each part scrolling inside itself; the map
  follows its box when that changes size. The tab shown is the one in the page's address
  (`?tab=route`, `stays`, `pois` or `sharing`; none for Timeline), also after the browser's Back
  and Forward; choosing a tab replaces the address, so the tab survives a reload and can be
  linked to; an unknown tab opens Timeline. The tabs are real tabs for a keyboard and a screen
  reader (a named tab list, tab roles, arrow keys, a visible focus); each panel is named by
  its tab, without a heading of the same name. A tab cannot be chosen before the page is
  ready, like a button. What was typed or chosen in a tab is kept when another tab is
  opened. A tab a role does not see is left out, not shown empty; today every role that
  sees the trip sees every tab, because every member sees the members.
  The trip's Edit button turns the page's edit mode on, for someone who may edit the trip. Only
  there the page shows the form for its name, dates and travel mode and the buttons to delete
  the trip (not for a writer), to choose, replace and remove its header photo (FR-82) and to
  change and remove its home (FR-02). Saving or cancelling the form leaves edit mode. Using one
  of those buttons keeps what is typed in the form, and saving or cancelling the form keeps a
  home that is being picked.
  The Stays tab lists the stays and, in a card of their own under them, the crossings in the order of
  the journey (FR-08): each with its harbours ("Kiel → Göteborg") as the link to its page, its dates, the times when known and
  the nights on board, with "add a crossing" for someone who may edit; a reader of a trip without
  crossings does not see that card.
  The stays without dates (FR-04) are a group with the heading "Without dates" in the stays' card, under the stays with dates; the heading is
  there only while the group shows a stay. A row has "Without dates" as the chip in place of the dates. Such a stay's page has
  the same chip, its POIs as a plain list (FR-22), and no card for the day plan.
  A stay's row has its type and dates as chips, then those about its options, with the notice under them (FR-09).
  Each stay on the Stays tab and each POI on the POIs tab has a "show on map" button for everyone who sees the trip: it
  shows the place on the map as FR-33 says, and on a phone scrolls the page to the map. The open tab stays open, on a wide
  screen the list stays where it is, and while selecting POIs (FR-12) it does not select the row.
  Both lists can be searched and filtered (FR-43).
  A crossing's page shows its harbours as the title, the dates, the times when known and the nights on
  board, then each harbour in a card of its own (next to each other on a wide screen) with its name,
  "Open in Google Maps" (FR-35) and its address to copy (FR-36), and a map with both harbours and the line between them (FR-30, FR-31). Someone who
  may edit the trip can change the crossing there, in the form of FR-08, whose Cancel leaves it as it was, and
  remove it after a confirmation that names it; a reader sees no
  button to change anything. It has no POIs, place card, photo or travel times.
  The way back: the header's menu starts, on every page and for whoever is logged in, with "Trips" with a house icon,
  marked as the current page on the trip list; the app's name links there too. On a phone an admin's menu too fits
  without sideways scrolling. Every page below the trip list starts with a link, after an arrow that is not read out, to the page above
  it, always the same one whatever page the visitor came from: the trip's page and the page of a new trip with
  "Trips", the pages of a stay, a POI and a crossing and of a new one with the trip's name (the "trip link"). Both links are as high
  as a button.
  Where the trip opens after a change: saving the trip or its home fetches the page's data again
  and keeps the tab that was open. A new stay, a removed stay, a cancelled new stay and the trip link on
  the page of a stay or a new stay open the Stays tab, and so do a new crossing, a cancelled new one, a removed one and the
  trip link on the page of a crossing or a new one. A new POI without a stay, a deleted POI, a cancelled new
  POI and the trip link on the page of a POI or a new POI open the POIs tab; a new POI with a stay opens that
  stay's page. A changed stay, crossing or POI opens its own page again. A new stay opened from a gap of
  the timeline (its address has `arrival` and `departure`, FR-83) opens the Timeline tab after
  saving and after Cancel, and so does a new crossing opened from one; but a new stay saved without dates (FR-04) always
  opens the Stays tab, where it shows.
- FR-81: The screens are compact: the sizes of headings, the gaps between parts, the size
  of buttons and the style of list rows are set once in shared components, not per screen.
  Lists (trips, stays, POIs, legs, members, invitation links, a stay's day plan, the admin's
  users and categories) show one item per row with its main facts on one line where the width allows,
  wrapping at phone width without sideways scrolling; a POI's three travel times on a
  stay's page are one line on a wide screen. Forms place short fields next to each other on
  a wide screen (dates, travel mode; type and dates of a stay (under the choice "No dates yet", FR-04), its price and availability; category and stay of a POI;
  coordinates and name of a place; a date and its time of a crossing) and under each other on a phone; text fields keep 16 px
  text. The route tool is two lines where the width allows: from and to, then the mode, the
  button and the answer (the answer under the button where there is no room for it). On a wide
  screen a stay's map is lower than on a tablet, so its reachability tool starts on the first screen. A card's padding and the gap between cards are one value in every theme; a theme changes
  only a card's corners, shadow, border and tint (FR-74).
  The sections of a screen are built from a few shared blocks: a section card (a card with a title
  and its icon; never a title that repeats the tab it is in, FR-80, so the route tool and the stays
  have none, nor has the POIs card, whose groups each have a heading, FR-42; the crossings card is titled "Crossings"), a list row with a leading icon (the icon of
  the item's kind: a stay's type, a crossing, a POI's category, a leg, a member, an invitation link, a trip, a user), a chip
  for a fact (a distance, a time, a date range, a role, a category or a state), an empty state (an
  icon and one sentence), a notice (a warning sign and one sentence), a summary line for a total, and a confirm box (a card with the question
  and its buttons). On the trip page the header, home and the route tool are a card without rows;
  the legs, stays, POIs, members and invitation links are lists of rows, the legs with their total
  as the summary line. On a stay's page its facts, its place card and reachability are cards
  without rows, and its POIs with their travel times and its day plan are lists of rows; a stay with two or
  more options (FR-09) has the card "Options" under its facts, before the map: a row for each, in the order they
  were added, with the icon of its type, its name, "chosen" in words for that one, type, availability and price as chips,
  its address with "Copy address", notes, website, the link to Google Maps and, for who may edit, choose and
  remove (not on the chosen one) and change. A form or a confirmation opens on the page itself, and after choosing, saving,
  removing or cancelling the stay's page shows; why a choice failed is said under its button. The other options are
  on the map of that page too (FR-30). "Add an option" is under the rows, with one option next to
  the stay's own buttons; with ten a sentence says that there is no room for more. "Compare drives" (FR-28) is
  under the rows too, with under it how it goes and for which travel mode the times are; on a
  POI's page its facts and its place card are cards, and on a crossing's page its facts and each harbour. The trip list and the admin's lists of users and categories are each
  a card with a list of rows. The place card is last on a stay's and a POI's page: its details
  arrive after the page, and nothing below it can move then. Every block takes its look from the
  theme (FR-74).
- FR-82: The trip page shows a header image above the trip's name: the trip's own header photo
  when it has one, else the photo of the viewer's theme (FR-74), else none (the default theme and the themes
  from coast on have no photo). The trip list shows the same image as a small strip per trip; the list's answer says
  per trip whether it has a photo of its own (`headerPhoto`), so no request per trip is needed to
  know. Someone who may edit the trip chooses, replaces and removes its own header photo in edit
  mode (FR-80), with the chooser of FR-19, the search starting with the trip's name in the UI language; it is kept like
  an example photo (NFR-18: the same search, limits, offered ids per trip, download, picture
  store and backup), but in Pixabay's 1280 px size (at most 2 MB), one per trip, removed with
  the trip, and shown with the credit "Header photo:
  {photographer} / Pixabay" (with the link of FR-19) on a solid band over the photo. A reader sees
  it. When its file cannot be loaded there is no image, and who may edit reads so, as in FR-19.
  Without `PIXABAY_API_KEY` the action is not offered and the theme's photo shows; a photo
  chosen before still shows and can be removed. The photos of the seven themes that have one are picked once from
  Pixabay and served by the app itself (`/themes/<theme>.jpg`, 1280 × 640 px, under 250 kB), each
  shown in the strip at a height chosen for it so the strip shows what the theme is; their
  photographer, Pixabay page and the Pixabay Content License are listed on a "Photo credits" page
  linked from the profile. The image has a fixed height (low on a phone, so the map stays on the
  first screen; on a wide screen the page still does not scroll, FR-80), never blocks the page
  (decoded asynchronously; lazily loaded in the list), and one that fails to load leaves the header
  without a picture. The name is never on the photo: it is under it on the page, in the theme's
  text colours, so it meets WCAG AA in every theme and mode; the strips have the theme's corners.
  No upload from the device, no full-page background photo; a page background made in CSS (FR-74)
  is allowed.
- FR-83: The trip page's first tab is the trip's timeline: the journey from home, through each
  stay and crossing in the order of the journey (FR-21), back home, from top to bottom, as an ordered list in reading order.
  Home is the first step; then for each leg a connector with the travel mode's icon and the leg's
  distance and travel time as chips (FR-25), then the stay or crossing it leads to as a card. A stay's card: the icon of its
  type, its name as the link to its page, its type, dates and number of nights as chips, then
  those about its options, with the notice under them (FR-09), its
  picture when one is stored (its place's own of FR-18, else its example photo of FR-19), and its
  POIs grouped per day of the stay in their order (FR-50 to FR-52), then those without a day
  under "no day"; POIs without a stay are not on the timeline. A crossing's card: a ship as its icon,
  its harbours ("Kiel → Göteborg") as the link to its page, and as chips its dates with the times when
  known and its nights on board. Home again is the last step, with
  the trip's total distance as the summary line. A "show on map" action per stay selects it on
  the map (zoomed in, its popup open) and on a phone scrolls the map into view; one per crossing does the same with
  both its harbours in view (FR-33). It is beside the name of the stay or the crossing,
  except on a phone in a theme whose row actions show their icon and text (FR-74): there it is under
  the name, so a long name has the card's whole width. A gap is the
  nights between the date one stay or crossing ends and the date the next one starts, and also between
  the trip's start and the first one and between the last one and the trip's end; starting on the day
  the one before ends is no gap, and neither is a night on board. A crossing within one day splits the
  gap it falls in, each part with its own dates. A gap shows its number of days ("2 days not planned") and its
  dates, and for someone who may edit "add a stay here", which opens
  `/trips/:id/stays/new?arrival=...&departure=...` with the gap's dates filled in, and "add a crossing
  here", which opens `/trips/:id/crossings/new` with the same two dates: the crossing departs on the gap's
  first day and arrives the day after. Both forms
  ignore values that are not dates inside the trip with a night between them. A trip without
  stays and crossings shows the empty state with "add the first stay" for someone who may edit. With only stays without dates (FR-04) and
  no crossings it says that there are no stays with dates yet, with "add stay" for someone who may edit. A trip without
  a home has no home steps, only the legs between the stays and crossings. The timeline and the Route tab share
  the one request for the legs: until they are there the connectors keep their place, when they
  are refused the stays and crossings still show, the connectors carry no numbers and the message shows once,
  and a leg without a route says so as in the legs list. Opening the timeline asks no outside
  service anything; only the stored pictures shown are fetched from the app. A reader sees the
  timeline without any edit action.
  On a wide screen (from 1024 px, FR-80) the timeline is also a strip: one line from the trip's
  start date to its end date, with each stay a segment as long as its nights in date order and
  the gaps empty; a trip without stays and crossings shows the empty line. A crossing with nights on board is a
  segment too, striped, so it is told from a stay without its colour; one within a day has none. On the trip page it is under the
  trip's name, each segment a button named with the stay's name, or the crossing's harbours, and dates that opens the Timeline
  tab, scrolls to that stay or crossing and selects it on the map. The trip list shows a small strip per trip,
  not interactive, with a text alternative ("3 stays, 12 of 14 nights planned"). Both strips' text names the crossings only when
  there are any ("3 stays, 1 crossing, 13 of 14 nights planned"), and counts their nights as planned. The list's
  answer carries the dates of each trip's stays and crossings, so no request per trip is needed. While the trip runs a
  marker shows today, from the device's date; it is placed once the page is ready, over the line,
  so nothing moves. A phone shows neither strip.
- FR-84: The app has a mark: a white map pin with a sun over the sea, on a teal rounded square. It is in
  the header of every page, in front of the app's name, and large above the login form, next to the
  name. The browser tab shows the same pin with only the sun, also without a login. The mark is decoration
  (screen readers skip it; the name is translated text) and keeps its own colours in every theme and
  in light and dark mode.

## 5. Non-functional requirements

- NFR-01: One `docker-compose.yml` runs the whole app (frontend, backend, database) with
  a single `docker compose up`, locally and on the host where it is reachable for
  phones during the holiday.
- NFR-01a: Only the frontend is exposed on the host; its port is configurable via `.env`
  with a working default, so the app can run next to other software on the same machine.
  The backend and the database are reachable only inside the docker network.
- NFR-01b: A separate `docker-compose.test.yml` runs the test setup (own test database,
  external services replaced by fixed test responses, own configurable ports for
  frontend, backend and the fake services), so tests can run
  without touching or stopping the normal app and its data.
- NFR-02: Uses only free services; no credit card or paid plan required.
- NFR-03: All external API calls go through the backend; API keys are never exposed
  to the frontend.
- NFR-04: Route and matrix results are cached in the database
  (key: from coordinates, to coordinates, profile) to stay within free API limits.
  Coordinates are rounded, so moving a place results in a new calculation.
- NFR-05: The backend respects rate limits (throttling and retry on HTTP 429). One user gets a
  share of the OpenRouteService calls: at most `ORS_USER_REQUESTS_PER_MINUTE` a minute (a quarter
  of `ORS_REQUESTS_PER_MINUTE`, at least 1, when not set) and `ORS_USER_REQUESTS_PER_DAY` in any 24 hours
  (200 when not set), so one user cannot use up the minute's or the day's calls of everyone.
  Over their share, that user's new routes, travel times and areas are unavailable, as when the
  budget is used up; cached answers stay available. Comparing the drives of a stay's options (FR-28) takes at most
  two calls per option, so with many new options one press may not get them all.
- NFR-06: Search input is debounced (≥ 300 ms) before calling the geocoder.
- NFR-07: API keys and configuration are stored in `.env` files, not in source control.
- NFR-08: The UI is responsive and usable on a laptop and a phone (primarily iOS Safari).
- NFR-09: Coordinates are stored consistently; conversion between [lon, lat] (GeoJSON/ORS)
  and [lat, lon] (Leaflet) happens in one helper module.
- NFR-10: The UI is built from reusable components based on Chakra UI; a theme's look (FR-74)
  comes in through them and Chakra UI's recipes, not through a screen's own corners or shadows.
- NFR-11: All UI texts come from translation files (NL and EN); no hard-coded UI strings
  in components. The names of the POI categories are data: the database has them in both languages (FR-11).
- NFR-12: Light and dark mode use Chakra UI's color mode; components use theme tokens,
  no hard-coded colors, also for a theme's page background. The map keeps the standard light tiles in both modes; only the
  UI around and on top of the map (popups, controls) follows the mode.

- NFR-13: The database and the place pictures (FR-18, with the example photos of FR-19) are backed up automatically every day by
  a service in `docker-compose.yml`, to a folder on the host, as a pair with one name. The folder
  and the number of days kept are configurable via `.env`. Restoring a backup is a documented
  command and brings back the database and the pictures together, or neither.
- NFR-29: The backup reports each success to an address set in `.env`; without the address it
  reports nothing. A success is a backup whose dump and pictures were both written, daily or by
  hand; a failed backup, a restore or a prune reports nothing. The address must be `https` (the
  service does not start otherwise); a report that fails or takes over 10 seconds is logged and
  does not fail the backup.
- NFR-26: No container of the app runs its process as root, in `docker-compose.yml` and in the test
  stack; CI fails when one does.
- NFR-14: When two members edit the same item at the same time, the last save wins.
- NFR-15: Passwords are stored only as a salted hash; sessions use an http-only cookie.
- NFR-32: Too many failed logins and wrong current passwords at a password change (FR-65) together
  (`LOGIN_MAX_ATTEMPTS`, by default 10, within `LOGIN_ATTEMPT_WINDOW_MINUTES`, by default 15) lock a
  username for the visitor's address, also with the correct password. An IPv6 visitor counts by its
  /64 network, not by one address, since anyone with IPv6 has a whole /64 to try from. On top of
  that, `LOGIN_MAX_USERNAME_ATTEMPTS` (by default 10 times `LOGIN_MAX_ATTEMPTS`) of them from all
  addresses together lock the username from every address, for the same window. A correct password
  clears the count of its own address only.
- NFR-33: At most `PASSWORD_CHECKS_AT_ONCE` (by default 2) password hashes and checks run at the
  same time (login, password change, sign-up, an admin creating a user or resetting a password),
  and at most `PASSWORD_CHECKS_WAITING` (by default 20) more wait their turn, so logins with ever
  new usernames, which the lock of NFR-32 does not stop, cannot slow the app for everyone. A login
  that finds the queue full is answered HTTP 503 `busy` at once, without a check and without
  counting an attempt; the login page says it is busy and to try again. Any other request that
  needs a password check then gets the same answer.
- NFR-16: Place details (FR-16) are cached in the database per OpenStreetMap object, whichever
  trips have it, including the result that nothing is known; opening a page never asks the
  services again, except for "nothing known" once it is 7 days old. A failed lookup is not
  cached; when only Wikidata fails, what OpenStreetMap knows is shown but not cached. A failed or
  incomplete lookup is answered as it was, for views and refreshes alike, for 10 minutes (kept in
  the API's memory, at most 1000 of them); a cached entry is answered rather than an incomplete
  refresh. Lookups of the same object at the same time share one. The backend asks Nominatim at most once a second,
  asks Wikidata only for the descriptions in the UI languages and the official website, reads no
  answer larger than 1 MB, names the app in the User-Agent of every call to Nominatim and
  Wikidata (with a contact address from `.env`, which whoever runs the app should set), and gives
  one lookup 5 seconds in all, its wait for a turn included. A lookup whose turn would leave it
  less than 1 second, or that would be a third waiting turn of the same user, is refused: the
  card shows what is cached, or nothing, and the lookup is not remembered as failed, so the next
  view asks again.
- NFR-17: Place pictures (FR-18) are files in a folder on the host (`PICTURES_DIR` in `.env`,
  mounted into the API), readable by their owner only, written whole or not at all, under a name
  the server makes up. The backend downloads them only from the Commons hosts in `.env` (Commons'
  API, and its media hosts over `https`), follows redirects by hand and only to those hosts, at
  most 3, sends no cookies or keys, reads at most 4 MB, judges the type from the bytes (JPEG,
  PNG or WebP only), asks a standard thumbnail width (960 px), asks Commons one call at a time
  for the whole app, and gives the picture 10 seconds on top of the lookup's 5. The author is
  reduced to plain text, and the licence is a link only to a known licence host, always over
  `https`. A media address with an encoded slash or backslash in its path is refused. One
  picture is kept per OpenStreetMap object, like its details. All pictures together take at most
  `PICTURES_MAX_MB` megabytes (200 when not set): a picture that would go over it, or that cannot
  be stored, is not stored, and the place's details are cached without it; on a refresh the place
  keeps the picture it had. The budget bounds the folder, not the disk: the disk needs about
  (`BACKUP_KEEP_DAYS` + 2) times it free, as each daily backup copies the folder. Details whose picture
  file cannot be read are forgotten, so the next view fetches them anew. A chosen example or header photo
  whose file is missing is never forgotten by the app: an empty or wrongly mounted folder looks the same,
  and a choice does not come back by itself. At its start and then
  daily the API removes the pictures and leftover partial files in the folder that no place picture
  or example or header photo (FR-19, FR-82) names and that are over an hour old, such as those a
  crash, a failed removal or a restore left behind, so they do not go into every backup (NFR-13);
  a younger file may be one being stored. Any other file in the folder is left alone. While the
  database names none of the old pictures in the folder, as an empty or wrong database, those
  pictures all stay (only leftover partial files go) and the API logs why. A picture saved while
  the database write of its details failed is removed at once when no row names it; when the
  database cannot say, it stays, and counts against `PICTURES_MAX_MB`, until this daily removal.
- NFR-18: Example photos (FR-19) follow Pixabay's API rules (https://pixabay.com/api/docs/). Only
  the backend calls Pixabay, with the key from `.env`, which is never logged or sent anywhere else:
  the search's address carries it, so no address is logged with its query and errors are logged
  only as fixed texts (with at most an address without its query). A search asks for 9 photos (`image_type=photo`, `orientation=horizontal`,
  `safesearch=true`), at most 100 characters of words; its answer is cached in the API's memory for
  24 hours by its words (case and spaces aside) and language, with its thumbnails, so the same
  search asks nothing of Pixabay or its hosts; at most 1000 answers and 20 MB of thumbnails (an
  answer is at most about 1.2 MB), and an answer without a single thumbnail is not cached. At most
  100 searches a minute go out, at most 10 of them for one user; when Pixabay's `X-RateLimit-Remaining` is 0, or it answers HTTP 429,
  none go out until its `X-RateLimit-Reset` (60 seconds when it gives none) and the chooser says
  "too many requests". The search gets `PIXABAY_TIMEOUT_SECONDS` (8 when not set) with its
  thumbnails; the download as much again. Thumbnails (`previewURL`, at most 100 kB each) and the
  chosen photo (`webformatURL`, at most 640 px, 1 MB; a trip's header photo of FR-82 `largeImageURL`,
  at most 1280 px, 2 MB, as a header is as wide as a wide screen) are downloaded only from the media hosts in
  `.env` (`https://pixabay.com/` and `https://cdn.pixabay.com/` by default: Pixabay's documentation
  puts thumbnails on `cdn.pixabay.com` and photos on `pixabay.com/get/`), with the shared download
  of NFR-17 (redirects by hand and only to those hosts, at most 3, no cookies or key, encoded
  slashes refused, size cap while reading) and judged by their bytes (JPEG, PNG or WebP). A search
  redirected anywhere is refused. A photo can be chosen only by an id the API showed in that trip's
  chooser within the last 24 hours (Pixabay's photo addresses last that long; a trip keeps the ids
  of its last 90 results, at most 1000 trips are kept); it takes the photo's
  address and credit from its own cached answer. The photographer is plain text of at most 100
  characters. The chosen photo is stored with the place pictures (NFR-17: counts against
  `PICTURES_MAX_MB`, is in the backup); one per stay or POI. A place removed while its photo is
  being chosen is not found, and the new file is removed.
- NFR-27: The images hold only what the app needs to run; their sizes are reported in every CI
  run that builds the images and a size above the agreed limit fails the run. The limits are in
  `scripts/image-size-limits.txt`, at the size reached plus 10%, rounded to whole MB.
- NFR-28: The production images are built by GitHub Actions from `main` and pulled by the server;
  a deployment is started by hand. Only a push to `main` whose lint and test suites all pass
  pushes `web` and `api` (`linux/amd64`, private) to `ghcr.io`, tagged with the commit and `main`:
  the images those suites ran against and NFR-27 measured. The last 5 versions of each image are
  kept (and those tagged `main` and `production`); older ones are deleted, and so are untagged versions older
  than the newest tagged one. `docker-compose.yml`
  names the images by `IMAGE_PREFIX` (default: the compose project's name) and `IMAGE_TAG` in
  `.env`, so a server starts a chosen version without the sources, and `docker compose up --build`
  still builds on the machine itself (NFR-01).
  The deploy button is a workflow started by hand on `main`: it gives the images of a chosen, published and
  not older commit of `main` the tag `production`, and builds nothing. The server looks at that tag every 5 minutes, and
  after each use of the button pulls that version, makes a backup, starts it and waits until it is
  healthy; it does not go back by itself. GitHub holds no key to the server: the server reports the
  result to its log, to NFR-31's monitoring service and to an optional `https` address in `.env`
  (`DEPLOY_HEARTBEAT_URL`). Each image names the commit it was built from.
- NFR-25: In production the app runs on one Linux server behind an HTTPS proxy on that server;
  the server is built by a script in the repository (`scripts/setup-server.sh`, see "Deploy" in
  the README).
- NFR-30: One public check tells an outside uptime check whether the app works: `GET /api/health`
  (the API's `GET /health`, through the web app) answers 200 with the plain text `ok` when the API
  can reach its database, and 503 with `unavailable` otherwise. It says nothing more, so it gives
  nothing away. The status page (`/status`) with the details (API reachable, database reachable, the running version)
  is for admins only, after login; other users get "forbidden", a visitor without a session the
  login page. While the database or the API is down, the admin gets the unavailable page there
  (who is logged in cannot be checked); the outage signal is the 503 of `/api/health`.
- NFR-31: In production the logs and the server's figures go to one monitoring service; the keys
  for it live on the server only. Grafana Alloy, installed by the set-up script with a
  configuration in the repository, sends the logs of the app's containers (labelled with their
  service), the log of the deploy button's updates (NFR-28), Caddy's access log of every site and the server's processor, memory and disk figures to Grafana Cloud; it reads the keys
  from a file only root can read, and without that file the script skips it and says so. Grafana
  Cloud also checks `/api/health` (NFR-30) from outside and alerts when the app is down or the disk is over 80%
  full (see "Monitoring" in the README).
  The access log is sent whole, with the visitor's IP address, user agent and request path in each
  line (chosen in December 2026, over shortening the address or sending selected fields), because
  Grafana Cloud keeps it only briefly: 14 days, fixed on the free plan. Only secrets are left out:
  invitation tokens, cookies and authorization headers are redacted before a line leaves the
  server. Address, path and status are never labels.

### 5.1 Testing
- NFR-20: Unit tests cover the logic in frontend and backend (e.g. coordinate helper,
  date/stay validation, permissions, cache keys, distance/duration formatting).
- NFR-21: A Bruno collection in the repository is the regression test for the backend
  REST API; it covers every endpoint, including permission checks (owner, writer,
  reader, non-member), and runs from the command line.
- NFR-22: Playwright end-to-end tests cover the main user flows in the browser
  (log in, create a trip with stays and POIs, day planning, invite a traveller,
  switch language and light/dark mode), including a phone-sized WebKit (iOS Safari) run.
- NFR-23: Automated tests never call the real external services (OpenRouteService,
  Photon, tile servers, Nominatim, Wikidata, Wikimedia Commons, Pixabay); these are replaced by fixed test responses, so tests are
  repeatable and do not use API quota.
- NFR-24: All three test suites can be started with one command each and run against
  the test compose setup (NFR-01b).

## 6. Tech stack

| Layer        | Choice                                                  |
|--------------|---------------------------------------------------------|
| Frontend     | Next.js (TypeScript), react-leaflet (loaded client-side, no SSR) |
| UI components | Chakra UI, wrapped in reusable app components          |
| Map tiles    | OpenStreetMap standard tiles (or OpenFreeMap)           |
| Backend      | Separate Node.js service (TypeScript), REST API         |
| Database     | PostgreSQL (optionally PostGIS)                         |
| Routing      | OpenRouteService API (directions, matrix, isochrones)   |
| Geocoding    | Photon (search + reverse)                               |
| Place details | OpenStreetMap Nominatim (`lookup` with extra tags) and Wikidata (`wbgetentities`) |
| Open in Google Maps | Google Maps URL (no API key)                     |
| Runtime      | Docker; `docker-compose.yml` (app) and `docker-compose.test.yml` (tests) |
| Testing      | Vitest + React Testing Library (unit), Bruno (API regression), Playwright (end-to-end); run locally and on GitHub Actions on every push |

## 7. External services and limits

| Service               | Used for                         | Limits / rules                                   |
|-----------------------|----------------------------------|--------------------------------------------------|
| OpenRouteService (free plan) | Directions, matrix, isochrones | Approx. 2,000 directions/day, 500 matrix/day, 500 isochrones/day, 40 req/min; free API key required. The app gives each user a share: `ORS_USER_REQUESTS_PER_MINUTE` a minute and `ORS_USER_REQUESTS_PER_DAY` a day (NFR-05) |
| Photon (photon.komoot.io) | Search and reverse geocoding  | Fair use; debounce requests                     |
| OSM tile servers      | Map display                      | Follow the OSM tile usage policy; show attribution |
| Nominatim (nominatim.openstreetmap.org) | Tags of a place's OSM object (website, opening hours, Wikidata item) | At most 1 request/second for the whole app; identify the app in the User-Agent; cache results; show attribution (usage policy) |
| Wikidata (www.wikidata.org) | Description, official website and picture (P18) of an item | Descriptive User-Agent with contact information (Wikimedia User-Agent policy); requests in series; cache what can be cached (API etiquette) |
| Wikimedia Commons (commons.wikimedia.org, upload.wikimedia.org, thumb.wikimedia.org) | A place's picture and its credit | Same User-Agent; one API request at a time; standard thumbnail sizes only, via the imageinfo API; no hotlinking (the app stores and serves the file); credit author and licence (Commons:Reusing content outside Wikimedia, Robot policy) |
| Pixabay (pixabay.com/api, cdn.pixabay.com) | Example photos of a stay or POI without a picture (optional, free API key) | 100 requests per 60 seconds per key (`X-RateLimit-*` headers, 429 beyond); cache requests 24 hours; no permanent hotlinking (download the photo to the server); show users where the photos are from; real human requests only, no mass downloads (API documentation) |

Fallback (future): self-host OpenRouteService or Valhalla in Docker for unlimited routing.

## 8. Data model (draft)

- User: id, username, name, passwordHash, isAdmin, active, language (nl | en),
  colorMode (light | dark), theme (default | beach | forest | mountains | sunset | camping |
  river | desert | coast | vineyard | safari | city | winter | night | roadtrip | aurora; default
  when not chosen)
- Place: id, name, lat, lon
- Trip: id, ownerId, name, startDate, endDate, home (Place, optional),
  travelMode (car | caravan | camper)
- TripMember: tripId, userId, permission (writer | reader)
- Invite: id, token, tripId, permission (writer | reader), createdBy, expiresAt, revokedAt
  (only the token's hash is stored; the id names a link in the owner's list and when revoking it)
- Session: id, userId, expiresAt
- Stay: id, tripId, arrive and depart (both or neither, FR-04), chosenOptionId (always one of its own options, FR-09)
- StayOption: id, stayId, type (camping | hotel | b&b | other), place (Place),
  osmType (N | W | R, optional), osmId (optional; both or neither), address (optional),
  mapsQuery (optional; only with osmType and osmId), priceCents (optional; for the whole stay, in whole
  euro cents), notes (optional), url (optional), availability (asked | available | full | booked,
  optional); removed with its stay
- Crossing: id, tripId, from (Place) and to (Place), each with osmType, osmId, address and mapsQuery
  as a stay option's, departureDate, arrivalDate, departureTime (optional), arrivalTime (optional); removed
  with its trip
- Poi: id, tripId, stayId (optional), day (date, optional), dayOrder, name, lat, lon,
  category (the code of a PoiCategory), url, notes, source (search | map-click | coordinates),
  osmType (N | W | R, optional), osmId (optional; both or neither), address (optional),
  mapsQuery (optional; only with osmType and osmId)
- PoiCategory: code (fixed), nameNl, nameEn, icon (a code of the app's icon set), photoWords (English;
  empty: its English name is used, but none for "other"), position (its place in the order), disabled. One that a POI has
  cannot be removed
- PlaceDetails (cache): osmType, osmId, descriptions (per UI language), website, openingHours,
  picture (optional: file, type, author, licence, licenceUrl, page), fetchedAt
- ExamplePhoto: optionId (of a stay), poiId or tripId (one place, or a trip for its header photo of FR-82; all
  null once it is gone, then removed with its file), file, type, photographer, page (optional), pixabayId
- Leg (cache): fromLat, fromLon, toLat, toLon,
  profile (driving-car | cycling-regular | foot-walking),
  distanceM, durationS, geometry (GeoJSON LineString), calculatedAt

## 9. Backend API (draft)

- GET /health                    (public: 200 `ok` or 503 `unavailable`, nothing more; NFR-30)
- POST /auth/login, POST /auth/logout, GET /auth/me
- PUT /auth/me                   { name, language, colorMode, theme, currentPassword, newPassword }
- GET/POST/PUT /users            (admin only: list, create, reset password, deactivate)
- GET/POST/PUT/DELETE /trips
- GET /trips?all=true            (admin only: every trip, each with its owner's name)
- GET /trips/:id/legs            (legs with the travel mode's times (FR-06), over the crossings:
  to a departure harbour and on from an arrival harbour)
- GET/POST/PUT/DELETE /trips/:id/stays   (GET gives each stay `picture`: "place" when its
  place's own picture is stored, else "example" when it has an example photo, else null; read
  from what is stored, nothing is fetched for it)
  - `arrivalDate` and `departureDate` are both null for a stay without dates (FR-04). GET gives stays with dates in date
    order, then those without in the order they were added
  - Adding and changing take null for both dates: a stay without dates. Left out or empty stays 400
    `validation_failed` with `required`, and one null with one date is `required` at the null one. Without dates there are no date
    rules, and the POIs of the stay lose their day
  - Every answer with a stay has its `type` and `place`, those of the chosen option, and `options`, all
    of them in the order they were added: `[{ id, chosen, type, place, priceCents, notes, url, availability }]`, null for what is not filled in
  - Adding and changing take `priceCents`, `notes`, `url` and `availability` for that option; left out, null
    and empty all mean none, so a change without them empties them
  - Changing takes `optionId`: the option all but the dates is for; left out, the chosen one. Anything that is not an option
    of this stay: 404 `not_found`, after the 400s and before the date rules
  - Refusals: those of `type`, `place` and the dates, then 400 `validation_failed` with, in this order,
    `priceCents` (`invalid` for anything but a whole number from 0 to 9,999,999), `notes` and `url` (as a POI's)
    and `availability` (`invalid` for an unknown code), then the date rules
- POST /trips/:id/stays/:stayId/options, PUT/DELETE .../options/:optionId   (add an option, 201; change one, the
  chosen one too, 200; remove one, 204; whoever may edit. They are read with the stays)
  - Adding and changing take `type`, `place`, `priceCents`, `notes`, `url` and `availability` as a stay does, and
    answer the option as it is in `options`; a new one is not chosen and comes last
  - Refusals: those of a stay without the dates; then 404 `not_found` for an unknown trip, stay or option, also an
    option of another stay; then 409 `too_many_options` for an eleventh, or 409 `option_chosen` for removing the
    chosen one, the only one included
- POST /trips/:id/stays/:stayId/options/:optionId/choose   (makes it the chosen one, also when it is already; 200, answers the
  stay; whoever may edit; 404 `not_found` as above)
- PUT /trips/:id/stays/:stayId/options/:optionId/url   { url }   (changes only the website of the option, chosen or not; 200,
  answers the option as it is in `options`; whoever may edit; left out, null and empty all mean none; refusals of `url` as a
  POI's, then 404 `not_found` as above)
- GET /trips/:id/stays/:stayId/options/drives   (FR-28, for viewers: `[{ optionId, before, after }]` in the order of the
  options, also with one; `before` and `after` are each `{ distanceMeters, durationSeconds }`, or `{ status }` as a leg has it
  (`no_route`, `unavailable`), or null without a step on that side, so both are null for a stay without dates; 404 `not_found` for an unknown trip or stay)
- GET/POST /trips/:id/crossings, PUT/DELETE /trips/:id/crossings/:crossingId   (list, in the order of the
  journey, for viewers; add, change and remove for whoever may edit; a change sends the whole crossing)
  - `{ id, from, to, departureDate, arrivalDate, departureTime, arrivalTime }`: `from` and `to` as a
    stay's `place`, the times `HH:MM` or null; in a request a time left out, null and empty all mean none
  - Refusals, in this order: 400 `validation_failed` or `invalid_coordinates` for `from`, then `to`
    (`field` is the side, `from`, or the side and the place's field, `from.name`), the dates (an
    arrival before the departure: `arrivalDate`, `before_departure`) and the times (`invalid`); then
    409 `crossing_outside_trip`, then 409 `crossing_overlaps`
  - A stay is refused after its own checks with 409 `stay_overlaps_crossing`, and new trip dates
    after `stays_outside_trip` with 409 `crossings_outside_trip`
- GET /trips/:id/stays/:stayId/travel-times   (`[]` for a stay without dates)
- GET/POST/PUT/DELETE /trips/:id/pois
  (a stay's and a POI's `place` has `osm`: `{ type, id }` or null, `address` and `mapsQuery` (the
  text of FR-35): text or null; search results have them too. Both texts are at most 200
  characters without control characters, and a `mapsQuery` without an `osm` is refused; left out,
  null and empty all mean none; a POI's `category` is the code of one, and one that does not exist,
  or is disabled and not the one the POI has already, is refused with 400 `validation_failed`)
- GET /poi-categories           (`[{ code, names: { nl, en }, icon, disabled }]` in their order; whoever is logged in)
- Managing the categories (FR-66; admin only, others get 403 `forbidden`). Every answer is the whole list as it is then, each
  category also with `photoWords` and `pois` (how many POIs have it):
  - GET /poi-categories/details
  - POST /poi-categories         { names: { nl, en }, icon, photoWords? }   (201; the API makes the code)
  - PUT /poi-categories/:code    { names?, icon?, photoWords?, disabled? }   (what is left out stays)
  - POST /poi-categories/:code/move   { direction: up | down }   (one place; at an end it stays)
  - DELETE /poi-categories/:code
  - Refusals: 400 `validation_failed` (`names.nl`, `names.en`, `icon`, `photoWords`, `disabled`, `direction`), 404
    `not_found`, 409 `name_taken` (`field` is the name), 409 `category_fixed` (what "other" does not allow) and 409
    `category_in_use` (a delete while a POI has it)
- PUT /trips/:id/pois/stay       { poiIds, stayId }   (assigns 1 to 1,000 different POIs of the trip to
  one of its stays, or with `stayId` null to none, all or nothing; 204; whoever may edit)
  - Refusals: 400 `validation_failed` for `poiIds` (`required` when left out or empty, `too_many`,
    `invalid` for anything but a list of ids, a POI twice, or one that is not of this trip) or `stayId`
    (`required` when left out, `invalid` when it is not a stay of this trip)
- GET /trips/:id/stays/:stayId/details, GET /trips/:id/pois/:poiId/details   (optional `lang`;
  `{ description, website, openingHours, picture }`, each null when unknown; `picture` is
  `{ author, licence, licenceUrl, page }`; viewers of the trip)
  - Of a stay an optional `optionId` in the query says which option's; left out, the chosen one. Anything that is not an
    option of this stay: 404 `not_found`, and nothing is asked of outside services
- GET /trips/:id/stays/:stayId/picture, GET /trips/:id/pois/:poiId/picture   (the picture's
  bytes with its type, `nosniff` and private caching; 404 when there is none; viewers of the trip)
  - Of a stay it takes the same optional `optionId` in the query, with the same meaning and 404
- POST /trips/:id/stays/:stayId/details/refresh, POST /trips/:id/pois/:poiId/details/refresh
  (fetched anew; whoever may edit the trip)
  - Of a stay it takes `optionId` in its body, with the same meaning and 404; without a body, the chosen one. A body that
    cannot be read or is no object: 400 `invalid_request`
- Under /trips/:id/stays/:stayId and /trips/:id/pois/:poiId, the example photo (FR-19):
  - GET .../example-photo   (`{ available, photo }`: whether photos can be searched, and the
    chosen photo's `{ photographer, page }` or null; viewers of the trip)
  - GET .../example-photo/file   (the photo's bytes, with the headers of the place picture; 404
    when there is none; viewers of the trip)
  - POST .../example-photo/search   `{ words?, language? }` (the default words when left out;
    `{ words, photos: [{ id, photographer, preview }] }`, `preview` a `data:` URL; whoever may edit)
  - PUT .../example-photo   `{ id }` (a photo just shown in this trip's search; answers its
    `{ photographer, page }`; whoever may edit), DELETE .../example-photo (whoever may edit).
    Of a stay both take `optionId`, the option it is for; left out, or without a body for DELETE, the chosen one.
    Anything that is not an option of this stay: 404 `not_found`, and nothing is downloaded. A body of either that cannot be
    read or is no object: 400 `invalid_request`
  - Refusals: 503 `example_photos_off` (no key), 429 `example_photos_busy`, 504
    `example_photos_timeout`, 502 `example_photos_failed`, 409 `example_photo_unknown` (an id not
    shown), 503 `example_photo_not_stored`
- Under /trips/:id, the trip's header photo (FR-82): GET, GET /file, POST /search, PUT and DELETE
  .../header-photo, as the example photo above, with the same roles and refusals; the default
  search words are the trip's name. GET /trips gives each trip `headerPhoto` (true when it has one).
- GET /trips gives each trip `stays: [{ arrivalDate, departureDate }]` and
  `crossings: [{ departureDate, arrivalDate }]`, the dates of its stays with dates and of its crossings in date
  order (the timeline strip of FR-83), also in an admin's list of all trips.
- GET /trips/:id/members, PUT/DELETE /trips/:id/members/:userId   (change a member's permission, remove a member)
- GET/POST /trips/:id/invites, DELETE /trips/:id/invites/:inviteId   (list without tokens, create, revoke)
- GET /invites/:token, POST /invites/:token/accept   (accept creates an account or uses the login)
- GET /geocode/search?q=...            (optional `lang`: the UI language)
- GET /geocode/reverse?lat=...&lon=...  (optional `lang`: the UI language; `{ name, address }`,
  each null when unknown)
- POST /routes/directions        { from, to, profile }
- POST /routes/isochrone         { location, profile, minutes }

## 10. Permissions
- Users are the household and occasionally a friend.
- Admin is a global flag: an admin can do everything (manage users, POI categories + trips from others).
- Permissions are per trip: the creator is the owner; other users can be added as
  writer (edit) or reader (view only) via an invitation link (FR-61).
- A user sees no trips they are not owner or member of (except admins).
- Who sees user data: member lists show the display name and permission; the owner and an
  admin also get each member's user id, to change or remove them by.

## 11. Future ideas

- Offline use on the phone during the holiday
- Train travel and public transport
- Suggest POIs near a stay via the Overpass API (attractions, supermarkets, viewpoints)
- Export trip (GPX / PDF)
- Self-hosted routing (ORS or Valhalla) for offline use
- Import places from a list or a Google Maps export

## 12. Open questions

- Hosting: settled, see NFR-25.

## 13. Github
Code: git@github.com:armand-janssen/holiday-planner.git (public)
Issues and Project board: https://github.com/armand-janssen/holiday-planner-tracker (private)
