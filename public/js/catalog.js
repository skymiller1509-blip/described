// Demo catalog. Every item has real alt text plus the details a sighted shopper
// would pick up at a glance: colour in everyday terms, how the fabric feels, how it hangs.
// Shared by the browser (to render the list) and the server (to resolve garment URLs and titles).

export const CATALOG = [
  {
    id: 'emerald-dress',
    title: 'Emerald satin wrap midi dress',
    category: 'Dress',
    image: '/catalog/emerald-dress.jpg',
    alt: 'Emerald green satin wrap dress with short fluttery sleeves, a V neckline and a fabric tie at the waist. The skirt falls to mid-calf with a soft, slightly uneven wrap hem.',
    colour: 'Deep emerald green, like a wine bottle held up to the light. The satin has a gentle sheen, so it catches light on the folds.',
    feel: 'Smooth, cool and slippery to the touch, like the lining of a good jacket. Light and flowing.',
    fit: 'Wraps across the body and ties at the waist, so you can set how snug it is. Mid-calf length. Flutter sleeves sit just above the elbow.',
    care: 'Hand wash cold or dry clean.',
  },
  {
    id: 'ankara-shirt',
    title: 'Ankara print short-sleeve camp shirt',
    category: 'Shirt',
    image: '/catalog/ankara-shirt.jpg',
    alt: 'Short-sleeve button-up shirt with an open camp collar, in a bold Ankara wax print of interlocking geometric shapes in burnt orange, cobalt blue and cream.',
    colour: 'Burnt orange, like terracotta or a ripe pawpaw, mixed with strong cobalt blue and creamy white in large geometric blocks. Busy and bright.',
    feel: 'Crisp, slightly stiff cotton with a smooth waxy surface that softens with washing.',
    fit: 'Boxy, relaxed fit with a straight hem made to be worn untucked. Sleeves end mid upper arm.',
    care: 'Machine wash cold, inside out, to keep the print bright.',
  },
  {
    id: 'cream-sweater',
    title: 'Cream cable-knit crew-neck sweater',
    category: 'Knitwear',
    image: '/catalog/cream-sweater.jpg',
    alt: 'Chunky cream cable-knit sweater with a round crew neck, raised twisted cable patterns down the front, and ribbed cuffs and hem.',
    colour: 'Warm cream, the colour of milky tea or natural undyed wool. Soft rather than bright white.',
    feel: 'Thick, soft and textured. You can trace the raised rope-like cables down the front with your fingers.',
    fit: 'Relaxed with dropped shoulders. Ends at the hip. Ribbed cuffs gather at the wrist.',
    care: 'Hand wash cool and dry flat.',
  },
  {
    id: 'navy-blazer',
    title: 'Navy single-breasted blazer',
    category: 'Tailoring',
    image: '/catalog/navy-blazer.jpg',
    alt: 'Navy blue tailored blazer with notch lapels, two front buttons and flap pockets at the hips.',
    colour: 'Dark navy blue, like the sky about half an hour after sunset. Reads almost black in dim light.',
    feel: 'Smooth, light wool with a structured, padded shoulder and a silky lining.',
    fit: 'Tailored, straight cut. Ends just below the hips. Two buttons; usually only the top one is fastened.',
    care: 'Dry clean.',
  },
  {
    id: 'breton-top',
    title: 'Red striped Breton top',
    category: 'Top',
    image: '/catalog/breton-top.jpg',
    alt: 'Long-sleeve white top with a wide boat neckline and thin horizontal red stripes across the body and sleeves. Plain white band across the shoulders.',
    colour: 'Crisp white with bright tomato-red stripes about a finger-width apart. Classic and cheerful.',
    feel: 'Medium-weight soft cotton jersey, like a good t-shirt but thicker.',
    fit: 'Straight, close but not tight. Wide boat neck sits near the collarbones. Full-length sleeves.',
    care: 'Machine wash warm.',
  },
  {
    id: 'mustard-cardigan',
    title: 'Mustard fine-knit V-neck cardigan',
    category: 'Knitwear',
    image: '/catalog/mustard-cardigan.jpg',
    alt: 'Mustard yellow fine-knit cardigan with a V neckline, five brown tortoiseshell buttons down the front and ribbed cuffs and hem.',
    colour: 'Mustard yellow, like Dijon mustard or turmeric. Warm and earthy rather than lemon bright.',
    feel: 'Thin, soft and slightly fuzzy knit. Light enough to layer.',
    fit: 'Regular fit, ends at the hip. The buttons are smooth and round, easy to find by touch.',
    care: 'Hand wash cool.',
  },
];

export const DEMO_PEOPLE = [
  {
    id: 'ada',
    name: 'Ada',
    image: '/demo/people/ada.jpg',
    alt: 'Ada, a synthetic adult model generated for this demo: a woman in her late twenties with dark brown skin and short natural black coily hair, standing facing the camera in a light grey t-shirt, black jeans and white sneakers.',
    note: 'Synthetic adult model generated with AI for this demo. Not a real person.',
  },
  {
    id: 'tunde',
    name: 'Tunde',
    image: '/demo/people/tunde.jpg',
    alt: 'Tunde, a synthetic adult model generated for this demo: a man in his early thirties with medium-deep brown skin, a short fade and a trimmed beard, standing facing the camera in a white t-shirt, dark grey chinos and black sneakers.',
    note: 'Synthetic adult model generated with AI for this demo. Not a real person.',
  },
];

export const findGarment = (id) => CATALOG.find((g) => g.id === id) || null;
export const findPerson = (id) => DEMO_PEOPLE.find((p) => p.id === id) || null;
