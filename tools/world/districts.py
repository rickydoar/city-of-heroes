"""Game districts: id, name, lat, lon, radius (m), min level, max level, style profile."""

DISTRICTS = [
    # 1-10
    ('embarcadero', 'Embarcadero', 37.7960, -122.3950, 420, 1, 8, 'downtown'),
    ('fidi-edge', 'Financial District', 37.7935, -122.4010, 480, 3, 10, 'downtown'),
    ('rincon-hill', 'Rincon Hill', 37.7875, -122.3925, 420, 4, 10, 'modern'),
    ('south-beach', 'South Beach', 37.7815, -122.3920, 480, 5, 10, 'soma'),
    # 8-20
    ('soma', 'SoMa', 37.7800, -122.4060, 800, 8, 16, 'soma'),
    ('union-square', 'Union Square', 37.7880, -122.4085, 420, 10, 16, 'downtown'),
    ('tenderloin', 'Tenderloin', 37.7840, -122.4140, 380, 12, 18, 'edwardian'),
    ('chinatown', 'Chinatown', 37.7950, -122.4065, 360, 12, 18, 'chinatown'),
    ('north-beach', 'North Beach', 37.8015, -122.4095, 480, 14, 20, 'edwardian'),
    ('telegraph-hill', 'Telegraph Hill', 37.8025, -122.4050, 260, 14, 20, 'edwardian'),
    ('fishermans-wharf', "Fisherman's Wharf", 37.8075, -122.4150, 600, 14, 20, 'wharf'),
    # 18-30
    ('nob-hill', 'Nob Hill', 37.7925, -122.4145, 480, 18, 24, 'edwardian'),
    ('russian-hill', 'Russian Hill', 37.8010, -122.4190, 520, 20, 26, 'edwardian'),
    ('civic-center', 'Civic Center', 37.7795, -122.4175, 480, 20, 26, 'civic'),
    ('mission-bay', 'Mission Bay', 37.7700, -122.3920, 800, 22, 28, 'modern'),
    ('mission', 'Mission District', 37.7595, -122.4180, 1100, 24, 30, 'victorian'),
    ('hayes-valley', 'Hayes Valley', 37.7765, -122.4255, 450, 24, 30, 'victorian'),
    ('dogpatch', 'Dogpatch', 37.7590, -122.3890, 600, 24, 30, 'industrial'),
    # 28-40
    ('marina', 'Marina', 37.8030, -122.4360, 700, 28, 34, 'marina'),
    ('cow-hollow', 'Cow Hollow', 37.7975, -122.4360, 450, 29, 35, 'marina'),
    ('pacific-heights', 'Pacific Heights', 37.7915, -122.4350, 800, 30, 36, 'victorian'),
    ('japantown', 'Japantown', 37.7855, -122.4300, 350, 30, 36, 'modern'),
    ('western-addition', 'Western Addition', 37.7805, -122.4330, 700, 31, 37, 'victorian'),
    ('castro', 'Castro', 37.7615, -122.4350, 650, 32, 38, 'victorian'),
    ('haight', 'Haight-Ashbury', 37.7700, -122.4470, 700, 34, 40, 'victorian'),
    ('potrero-hill', 'Potrero Hill', 37.7580, -122.4000, 750, 34, 40, 'victorian'),
    ('noe-valley', 'Noe Valley', 37.7500, -122.4330, 750, 34, 40, 'victorian'),
    ('bernal-heights', 'Bernal Heights', 37.7410, -122.4150, 850, 35, 40, 'stucco'),
    # 38-50
    ('presidio', 'Presidio', 37.7990, -122.4640, 1300, 38, 46, 'presidio'),
    ('golden-gate-park', 'Golden Gate Park', 37.7695, -122.4820, 1500, 40, 48, 'stucco'),
    ('inner-richmond', 'Inner Richmond', 37.7800, -122.4640, 1000, 40, 46, 'stucco'),
    ('outer-richmond', 'Outer Richmond', 37.7780, -122.4940, 1300, 43, 50, 'stucco'),
    ('inner-sunset', 'Inner Sunset', 37.7600, -122.4680, 1000, 41, 47, 'stucco'),
    ('outer-sunset', 'Outer Sunset', 37.7550, -122.4940, 1300, 44, 50, 'stucco'),
    ('parkside', 'Parkside', 37.7400, -122.4880, 1100, 44, 50, 'stucco'),
    ('twin-peaks', 'Twin Peaks', 37.7530, -122.4470, 700, 42, 50, 'stucco'),
    ('glen-park', 'Glen Park', 37.7370, -122.4380, 900, 40, 46, 'stucco'),
    ('west-portal', 'West Portal', 37.7380, -122.4620, 1200, 42, 48, 'stucco'),
    ('excelsior', 'Excelsior', 37.7220, -122.4280, 1300, 42, 48, 'stucco'),
    ('lakeshore', 'Lake Merced', 37.7220, -122.4880, 1300, 45, 50, 'stucco'),
    ('ingleside', 'Ingleside', 37.7180, -122.4580, 1200, 44, 50, 'stucco'),
    ('visitacion-valley', 'Visitacion Valley', 37.7130, -122.4060, 900, 46, 52, 'stucco'),
    ('daly-city', 'Daly City', 37.7010, -122.4600, 1500, 46, 52, 'stucco'),
    ('brisbane', 'Brisbane', 37.7000, -122.4050, 1200, 48, 54, 'industrial'),
    # 50-60
    ('golden-gate-bridge', 'Golden Gate Bridge', 37.8199, -122.4783, 1300, 50, 58, 'presidio'),
    ('marin-headlands', 'Marin Headlands', 37.8380, -122.5050, 2600, 52, 60, 'presidio'),
    ('sausalito', 'Sausalito', 37.8560, -122.4850, 1200, 52, 58, 'marin'),
    ('alcatraz', 'Alcatraz', 37.8267, -122.4230, 450, 54, 60, 'civic'),
    ('angel-island', 'Angel Island', 37.8600, -122.4320, 1000, 54, 60, 'marin'),
    ('treasure-island', 'Treasure Island', 37.8235, -122.3705, 900, 52, 58, 'modern'),
    ('yerba-buena', 'Yerba Buena Island', 37.8100, -122.3650, 550, 52, 58, 'marin'),
    ('bay-bridge', 'Bay Bridge', 37.7983, -122.3778, 1200, 50, 56, 'modern'),
    ('bayview', 'Bayview', 37.7300, -122.3880, 1500, 50, 58, 'industrial'),
    ('hunters-point', 'Hunters Point', 37.7260, -122.3680, 1000, 54, 60, 'industrial'),
]

# Curated looks for the most visible towers near the start: name regex -> (style, look id).
# Look ids index TOWER_LOOKS in src/world/styles.ts.
TOWER_LOOKS = [
    (r'555 California', 6, 1),            # dark carnelian granite
    (r'Embarcadero Center', 6, 2),        # white fins
    (r'181 Fremont|Park Tower|350 Mission|Salesforce|535 Mission|500 Folsom|MIRA|399 Fremont|340 Fremont', 4, 3),
    (r'Millennium Tower|Infinity|Jasper|One Rincon|LUMINA|Avery', 4, 4),
    (r'California Center|101 California|One Front|555 Mission|Chevron Tower|575 Market|First Market', 4, 5),
    (r'50 Fremont|44 Montgomery|McKesson|One California|100 Pine|One Maritime|650 California|425 Market|333 Market|45 Fremont|One Montgomery Tower|50 California', 6, 6),
    (r'Russ Building|Shell Building|Hunter-Dulin|Mills Tower|Four Fifty Sutter|Central Tower|140 New Montgomery|Standard Oil|Pacific Telephone|Hobart', 5, 7),
    (r'101 Montgomery|One Sansome|333 Bush|Marriott Marquis|Providian|Spear Tower|Stevenson Place|505 Montgomery', 6, 8),
    (r'Crown-Zellerbach|Hartford|Alcoa', 4, 9),
    (r'Hills Brothers|One Market|Rincon Center|Southern Pacific', 5, 10),
    (r'Hyatt Regency', 6, 11),
]
