import https from 'https';
import http from 'http';
import { searchCatalog } from './db.js';

function movieEntry(imdbId, title, originalTitle, year) {
    return {
        imdbId,
        id: imdbId,
        title,
        originalTitle,
        year,
        poster: `https://images.metahub.space/poster/medium/${imdbId}/img`,
        backdrop: `https://images.metahub.space/background/medium/${imdbId}/img`
    };
}

export const FRANCHISES_CATALOG = [
    {
        id: 'homem-de-ferro',
        name: 'Homem de Ferro',
        subtitle: 'Trilogia Completa (2008–2013)',
        category: 'Super-Heróis',
        icon: 'shield',
        description: 'A jornada completa de Tony Stark como o Homem de Ferro, desde a criação da armadura Mark I até a batalha contra o Mandarim.',
        aliases: ['homem de ferro', 'iron man', 'tony stark', 'trilogia homem de ferro', 'marvel'],
        movies: [
            movieEntry('tt0371746', 'Homem de Ferro', 'Iron Man', 2008),
            movieEntry('tt1228705', 'Homem de Ferro 2', 'Iron Man 2', 2010),
            movieEntry('tt1300854', 'Homem de Ferro 3', 'Iron Man 3', 2013)
        ]
    },
    {
        id: 'os-vingadores',
        name: 'Os Vingadores',
        subtitle: 'Saga Completa (2012–2019)',
        category: 'Super-Heróis',
        icon: 'shield',
        description: 'Todos os quatro filmes épicos dos Maiores Heróis da Terra reunidos contra Loki, Ultron e Thanos.',
        aliases: ['vingadores', 'os vingadores', 'avengers', 'the avengers', 'ultimato', 'guerra infinita', 'era de ultron', 'marvel'],
        movies: [
            movieEntry('tt0848228', 'Os Vingadores', 'The Avengers', 2012),
            movieEntry('tt2395427', 'Vingadores: Era de Ultron', 'Avengers: Age of Ultron', 2015),
            movieEntry('tt4154756', 'Vingadores: Guerra Infinita', 'Avengers: Infinity War', 2018),
            movieEntry('tt4154796', 'Vingadores: Ultimato', 'Avengers: Endgame', 2019)
        ]
    },
    {
        id: 'universo-marvel',
        name: 'Universo Marvel (Saga do Infinito)',
        subtitle: '23 Filmes em Ordem Cronológica (2008–2019)',
        category: 'Super-Heróis',
        icon: 'auto_awesome',
        description: 'A Saga do Infinito completa do Universo Cinematográfico Marvel, de Homem de Ferro até Homem-Aranha: Longe de Casa.',
        aliases: ['universo marvel', 'mcu', 'saga do infinito', 'infinity saga', 'marvel completa', 'vingadores', 'homem de ferro'],
        movies: [
            movieEntry('tt0371746', 'Homem de Ferro', 'Iron Man', 2008),
            movieEntry('tt0800080', 'O Incrível Hulk', 'The Incredible Hulk', 2008),
            movieEntry('tt1228705', 'Homem de Ferro 2', 'Iron Man 2', 2010),
            movieEntry('tt0800369', 'Thor', 'Thor', 2011),
            movieEntry('tt0458339', 'Capitão América: O Primeiro Vingador', 'Captain America: The First Avenger', 2011),
            movieEntry('tt0848228', 'Os Vingadores', 'The Avengers', 2012),
            movieEntry('tt1300854', 'Homem de Ferro 3', 'Iron Man 3', 2013),
            movieEntry('tt1981115', 'Thor: O Mundo Sombrio', 'Thor: The Dark World', 2013),
            movieEntry('tt1843866', 'Capitão América 2: O Soldado Invernal', 'Captain America: The Winter Soldier', 2014),
            movieEntry('tt2015381', 'Guardiões da Galáxia', 'Guardians of the Galaxy', 2014),
            movieEntry('tt2395427', 'Vingadores: Era de Ultron', 'Avengers: Age of Ultron', 2015),
            movieEntry('tt0478970', 'Homem-Formiga', 'Ant-Man', 2015),
            movieEntry('tt3498820', 'Capitão América: Guerra Civil', 'Captain America: Civil War', 2016),
            movieEntry('tt1211837', 'Doutor Estranho', 'Doctor Strange', 2016),
            movieEntry('tt3896198', 'Guardiões da Galáxia Vol. 2', 'Guardians of the Galaxy Vol. 2', 2017),
            movieEntry('tt2250912', 'Homem-Aranha: De Volta ao Lar', 'Spider-Man: Homecoming', 2017),
            movieEntry('tt3501632', 'Thor: Ragnarok', 'Thor: Ragnarok', 2017),
            movieEntry('tt1825683', 'Pantera Negra', 'Black Panther', 2018),
            movieEntry('tt4154756', 'Vingadores: Guerra Infinita', 'Avengers: Infinity War', 2018),
            movieEntry('tt5095030', 'Homem-Formiga e a Vespa', 'Ant-Man and the Wasp', 2018),
            movieEntry('tt4154664', 'Capitã Marvel', 'Captain Marvel', 2019),
            movieEntry('tt4154796', 'Vingadores: Ultimato', 'Avengers: Endgame', 2019),
            movieEntry('tt6320628', 'Homem-Aranha: Longe de Casa', 'Spider-Man: Far from Home', 2019)
        ]
    },
    {
        id: 'capitao-america',
        name: 'Capitão América',
        subtitle: 'Quadrilogia Completa (2011–2025)',
        category: 'Super-Heróis',
        icon: 'shield',
        description: 'A saga do Capitão América desde a Segunda Guerra Mundial até Admirável Mundo Novo.',
        aliases: ['capitao america', 'capitão américa', 'captain america', 'steve rogers', 'soldado invernal', 'guerra civil', 'marvel'],
        movies: [
            movieEntry('tt0458339', 'Capitão América: O Primeiro Vingador', 'Captain America: The First Avenger', 2011),
            movieEntry('tt1843866', 'Capitão América 2: O Soldado Invernal', 'Captain America: The Winter Soldier', 2014),
            movieEntry('tt3498820', 'Capitão América: Guerra Civil', 'Captain America: Civil War', 2016),
            movieEntry('tt14513804', 'Capitão América: Admirável Mundo Novo', 'Captain America: Brave New World', 2025)
        ]
    },
    {
        id: 'thor',
        name: 'Thor',
        subtitle: 'Saga Completa (2011–2022)',
        category: 'Super-Heróis',
        icon: 'flash_on',
        description: 'As aventuras do Deus do Trovão de Asgard até os confins do universo.',
        aliases: ['thor', 'ragnarok', 'mundo sombrio', 'amor e trovao', 'marvel'],
        movies: [
            movieEntry('tt0800369', 'Thor', 'Thor', 2011),
            movieEntry('tt1981115', 'Thor: O Mundo Sombrio', 'Thor: The Dark World', 2013),
            movieEntry('tt3501632', 'Thor: Ragnarok', 'Thor: Ragnarok', 2017),
            movieEntry('tt10648342', 'Thor: Amor e Trovão', 'Thor: Love and Thunder', 2022)
        ]
    },
    {
        id: 'guardioes-da-galaxia',
        name: 'Guardiões da Galáxia',
        subtitle: 'Trilogia Completa (2014–2023)',
        category: 'Super-Heróis',
        icon: 'rocket_launch',
        description: 'A trilogia espacial completa com Peter Quill, Gamora, Drax, Rocket e Groot.',
        aliases: ['guardioes da galaxia', 'guardiões da galáxia', 'guardians of the galaxy', 'groot', 'rocket', 'marvel'],
        movies: [
            movieEntry('tt2015381', 'Guardiões da Galáxia', 'Guardians of the Galaxy', 2014),
            movieEntry('tt3896198', 'Guardiões da Galáxia Vol. 2', 'Guardians of the Galaxy Vol. 2', 2017),
            movieEntry('tt6791350', 'Guardiões da Galáxia Vol. 3', 'Guardians of the Galaxy Vol. 3', 2023)
        ]
    },
    {
        id: 'homem-aranha-mcu',
        name: 'Homem-Aranha (MCU)',
        subtitle: 'Trilogia Tom Holland (2017–2021)',
        category: 'Super-Heróis',
        icon: 'blur_on',
        description: 'A trilogia do Homem-Aranha no Universo Marvel com Tom Holland.',
        aliases: ['homem aranha', 'homem-aranha', 'spider man', 'spider-man', 'tom holland', 'sem volta para casa', 'marvel'],
        movies: [
            movieEntry('tt2250912', 'Homem-Aranha: De Volta ao Lar', 'Spider-Man: Homecoming', 2017),
            movieEntry('tt6320628', 'Homem-Aranha: Longe de Casa', 'Spider-Man: Far from Home', 2019),
            movieEntry('tt10872600', 'Homem-Aranha: Sem Volta para Casa', 'Spider-Man: No Way Home', 2021)
        ]
    },
    {
        id: 'homem-aranha-classico',
        name: 'Homem-Aranha (Trilogia Clássica)',
        subtitle: 'Trilogia Tobey Maguire (2002–2007)',
        category: 'Super-Heróis',
        icon: 'blur_on',
        description: 'A trilogia clássica dirigida por Sam Raimi com Tobey Maguire.',
        aliases: ['homem aranha', 'homem-aranha', 'spider man', 'spider-man', 'tobey maguire', 'sam raimi'],
        movies: [
            movieEntry('tt0145487', 'Homem-Aranha', 'Spider-Man', 2002),
            movieEntry('tt0316654', 'Homem-Aranha 2', 'Spider-Man 2', 2004),
            movieEntry('tt0413300', 'Homem-Aranha 3', 'Spider-Man 3', 2007)
        ]
    },
    {
        id: 'espetacular-homem-aranha',
        name: 'O Espetacular Homem-Aranha',
        subtitle: 'Duologia Andrew Garfield (2012–2014)',
        category: 'Super-Heróis',
        icon: 'blur_on',
        description: 'Os dois filmes de O Espetacular Homem-Aranha com Andrew Garfield.',
        aliases: ['espetacular homem aranha', 'amazing spider man', 'andrew garfield', 'homem aranha'],
        movies: [
            movieEntry('tt0948470', 'O Espetacular Homem-Aranha', 'The Amazing Spider-Man', 2012),
            movieEntry('tt1872181', 'O Espetacular Homem-Aranha 2', 'The Amazing Spider-Man 2', 2014)
        ]
    },
    {
        id: 'aranhaverso',
        name: 'Homem-Aranha no Aranhaverso',
        subtitle: 'Saga Miles Morales (2018–2023)',
        category: 'Super-Heróis',
        icon: 'blur_on',
        description: 'As aclamadas animações do Aranhaverso estreladas por Miles Morales.',
        aliases: ['aranhaverso', 'spider verse', 'spider-verse', 'miles morales', 'homem aranha'],
        movies: [
            movieEntry('tt4633694', 'Homem-Aranha no Aranhaverso', 'Spider-Man: Into the Spider-Verse', 2018),
            movieEntry('tt9362722', 'Homem-Aranha: Através do Aranhaverso', 'Spider-Man: Across the Spider-Verse', 2023)
        ]
    },
    {
        id: 'pantera-negra',
        name: 'Pantera Negra',
        subtitle: 'Coleção Wakanda (2018–2022)',
        category: 'Super-Heróis',
        icon: 'shield',
        description: 'A saga de Wakanda no Universo Marvel.',
        aliases: ['pantera negra', 'black panther', 'wakanda', 'marvel'],
        movies: [
            movieEntry('tt1825683', 'Pantera Negra', 'Black Panther', 2018),
            movieEntry('tt9114286', 'Pantera Negra: Wakanda para Sempre', 'Black Panther: Wakanda Forever', 2022)
        ]
    },
    {
        id: 'doutor-estranho',
        name: 'Doutor Estranho',
        subtitle: 'Coleção Completa (2016–2022)',
        category: 'Super-Heróis',
        icon: 'auto_awesome',
        description: 'As aventuras místicas do Mago Supremo Stephen Strange.',
        aliases: ['doutor estranho', 'doctor strange', 'multiverso da loucura', 'marvel'],
        movies: [
            movieEntry('tt1211837', 'Doutor Estranho', 'Doctor Strange', 2016),
            movieEntry('tt9419884', 'Doutor Estranho no Multiverso da Loucura', 'Doctor Strange in the Multiverse of Madness', 2022)
        ]
    },
    {
        id: 'homem-formiga',
        name: 'Homem-Formiga',
        subtitle: 'Trilogia Completa (2015–2023)',
        category: 'Super-Heróis',
        icon: 'shield',
        description: 'A trilogia completa de Scott Lang no Reino Quântico.',
        aliases: ['homem formiga', 'homem-formiga', 'ant man', 'ant-man', 'vespa', 'quantumania', 'marvel'],
        movies: [
            movieEntry('tt0478970', 'Homem-Formiga', 'Ant-Man', 2015),
            movieEntry('tt5095030', 'Homem-Formiga e a Vespa', 'Ant-Man and the Wasp', 2018),
            movieEntry('tt10954600', 'Homem-Formiga e a Vespa: Quantumania', 'Ant-Man and the Wasp: Quantumania', 2023)
        ]
    },
    {
        id: 'deadpool',
        name: 'Deadpool',
        subtitle: 'Trilogia Completa (2016–2024)',
        category: 'Super-Heróis',
        icon: 'sports_martial_arts',
        description: 'Todos os filmes do mercenário tagarela, incluindo Deadpool & Wolverine.',
        aliases: ['deadpool', 'wolverine', 'wade wilson', 'marvel'],
        movies: [
            movieEntry('tt1431045', 'Deadpool', 'Deadpool', 2016),
            movieEntry('tt5463162', 'Deadpool 2', 'Deadpool 2', 2018),
            movieEntry('tt6263850', 'Deadpool & Wolverine', 'Deadpool & Wolverine', 2024)
        ]
    },
    {
        id: 'x-men',
        name: 'X-Men & Logan',
        subtitle: 'Saga Mutante (2000–2017)',
        category: 'Super-Heróis',
        icon: 'bolt',
        description: 'Os filmes principais dos X-Men nos cinemas até a despedida épica em Logan.',
        aliases: ['x-men', 'x men', 'xmen', 'wolverine', 'logan', 'mutantes', 'marvel'],
        movies: [
            movieEntry('tt0120903', 'X-Men: O Filme', 'X-Men', 2000),
            movieEntry('tt0290334', 'X-Men 2', 'X2', 2003),
            movieEntry('tt0376994', 'X-Men: O Confronto Final', 'X-Men: The Last Stand', 2006),
            movieEntry('tt1270798', 'X-Men: Primeira Classe', 'X-Men: First Class', 2011),
            movieEntry('tt1877832', 'X-Men: Dias de um Futuro Esquecido', 'X-Men: Days of Future Past', 2014),
            movieEntry('tt3385516', 'X-Men: Apocalipse', 'X-Men: Apocalypse', 2016),
            movieEntry('tt3315342', 'Logan', 'Logan', 2017)
        ]
    },
    {
        id: 'batman-cavaleiro-das-trevas',
        name: 'Batman: O Cavaleiro das Trevas',
        subtitle: 'Trilogia Christopher Nolan (2005–2012)',
        category: 'Super-Heróis',
        icon: 'dark_mode',
        description: 'A aclamada trilogia de Batman dirigida por Christopher Nolan.',
        aliases: ['batman', 'cavaleiro das trevas', 'dark knight', 'dc', 'coringa'],
        movies: [
            movieEntry('tt0372784', 'Batman Begins', 'Batman Begins', 2005),
            movieEntry('tt0468569', 'Batman: O Cavaleiro das Trevas', 'The Dark Knight', 2008),
            movieEntry('tt1345836', 'Batman: O Cavaleiro das Trevas Ressurge', 'The Dark Knight Rises', 2012)
        ]
    },
    {
        id: 'velozes-e-furiosos',
        name: 'Velozes e Furiosos',
        subtitle: 'Saga Completa 1 ao 10 (2001–2023)',
        category: 'Ação & Aventura',
        icon: 'speed',
        description: 'Toda a saga de Dominic Toretto e sua família das corridas de rua às missões globais.',
        aliases: ['velozes e furiosos', 'velozes', 'fast and furious', 'fast & furious', 'toretto'],
        movies: [
            movieEntry('tt0232500', 'Velozes e Furiosos', 'The Fast and the Furious', 2001),
            movieEntry('tt0322259', '+Velozes +Furiosos', '2 Fast 2 Furious', 2003),
            movieEntry('tt0463985', 'Velozes e Furiosos: Desafio em Tóquio', 'The Fast and the Furious: Tokyo Drift', 2006),
            movieEntry('tt1013752', 'Velozes e Furiosos 4', 'Fast & Furious', 2009),
            movieEntry('tt1596343', 'Velozes e Furiosos 5: Operação Rio', 'Fast Five', 2011),
            movieEntry('tt1905041', 'Velozes e Furiosos 6', 'Fast & Furious 6', 2013),
            movieEntry('tt2820852', 'Velozes e Furiosos 7', 'Furious 7', 2015),
            movieEntry('tt4630562', 'Velozes e Furiosos 8', 'The Fate of the Furious', 2017),
            movieEntry('tt5433138', 'Velozes e Furiosos 9', 'F9: The Fast Saga', 2021),
            movieEntry('tt5433140', 'Velozes e Furiosos 10', 'Fast X', 2023)
        ]
    },
    {
        id: 'john-wick',
        name: 'John Wick',
        subtitle: 'Quadrilogia Completa (2014–2023)',
        category: 'Ação & Aventura',
        icon: 'adjust',
        description: 'Todos os quatro capítulos da saga de ação estrelada por Keanu Reeves.',
        aliases: ['john wick', 'baba yaga', 'keanu reeves'],
        movies: [
            movieEntry('tt2911666', 'John Wick: De Volta ao Jogo', 'John Wick', 2014),
            movieEntry('tt4425200', 'John Wick: Um Novo Dia Para Matar', 'John Wick: Chapter 2', 2017),
            movieEntry('tt6146586', 'John Wick 3: Parabellum', 'John Wick: Chapter 3 - Parabellum', 2019),
            movieEntry('tt10366206', 'John Wick 4: Baba Yaga', 'John Wick: Chapter 4', 2023)
        ]
    },
    {
        id: 'missao-impossivel',
        name: 'Missão Impossível',
        subtitle: '7 Filmes Completos (1996–2023)',
        category: 'Ação & Aventura',
        icon: 'visibility_off',
        description: 'As missões de espionagem de Ethan Hunt com Tom Cruise.',
        aliases: ['missao impossivel', 'missão impossível', 'mission impossible', 'ethan hunt', 'tom cruise'],
        movies: [
            movieEntry('tt0117060', 'Missão Impossível', 'Mission: Impossible', 1996),
            movieEntry('tt0120755', 'Missão Impossível 2', 'Mission: Impossible II', 2000),
            movieEntry('tt0317919', 'Missão Impossível 3', 'Mission: Impossible III', 2006),
            movieEntry('tt1229238', 'Missão Impossível: Protocolo Fantasma', 'Mission: Impossible - Ghost Protocol', 2011),
            movieEntry('tt2381249', 'Missão Impossível: Nação Secreta', 'Mission: Impossible - Rogue Nation', 2015),
            movieEntry('tt4912910', 'Missão Impossível: Efeito Fallout', 'Mission: Impossible - Fallout', 2018),
            movieEntry('tt9603212', 'Missão Impossível: Acerto de Contas Parte 1', 'Mission: Impossible - Dead Reckoning Part One', 2023)
        ]
    },
    {
        id: 'piratas-do-caribe',
        name: 'Piratas do Caribe',
        subtitle: '5 Filmes Completos (2003–2017)',
        category: 'Ação & Aventura',
        icon: 'sailing',
        description: 'As aventuras do Capitão Jack Sparrow pelos sete mares.',
        aliases: ['piratas do caribe', 'pirates of the caribbean', 'jack sparrow'],
        movies: [
            movieEntry('tt0325980', 'Piratas do Caribe: A Maldição do Pérola Negra', 'Pirates of the Caribbean: The Curse of the Black Pearl', 2003),
            movieEntry('tt0383574', 'Piratas do Caribe: O Baú da Morte', 'Pirates of the Caribbean: Dead Man\'s Chest', 2006),
            movieEntry('tt0449088', 'Piratas do Caribe: No Fim do Mundo', 'Pirates of the Caribbean: At World\'s End', 2007),
            movieEntry('tt1298650', 'Piratas do Caribe: Navegando em Águas Misteriosas', 'Pirates of the Caribbean: On Stranger Tides', 2011),
            movieEntry('tt1790809', 'Piratas do Caribe: A Vingança de Salazar', 'Pirates of the Caribbean: Dead Men Tell No Tales', 2017)
        ]
    },
    {
        id: '007-daniel-craig',
        name: '007: James Bond (Daniel Craig)',
        subtitle: '5 Filmes Completos (2006–2021)',
        category: 'Ação & Aventura',
        icon: 'local_police',
        description: 'A era completa de James Bond interpretado por Daniel Craig, de Cassino Royale a Sem Tempo para Morrer.',
        aliases: ['007', 'james bond', 'cassino royale', 'skyfall', 'daniel craig'],
        movies: [
            movieEntry('tt0381061', '007: Cassino Royale', 'Casino Royale', 2006),
            movieEntry('tt0830515', '007: Quantum of Solace', 'Quantum of Solace', 2008),
            movieEntry('tt1074638', '007: Operação Skyfall', 'Skyfall', 2012),
            movieEntry('tt2379713', '007 Contra Spectre', 'Spectre', 2015),
            movieEntry('tt2382320', '007: Sem Tempo para Morrer', 'No Time to Die', 2021)
        ]
    },
    {
        id: 'indiana-jones',
        name: 'Indiana Jones',
        subtitle: '5 Filmes Completos (1981–2023)',
        category: 'Ação & Aventura',
        icon: 'explore',
        description: 'Todas as expedições arqueológicas clássicas de Indiana Jones.',
        aliases: ['indiana jones', 'arca perdida', 'templo da perdicao'],
        movies: [
            movieEntry('tt0082971', 'Os Caçadores da Arca Perdida', 'Raiders of the Lost Ark', 1981),
            movieEntry('tt0087469', 'Indiana Jones e o Templo da Perdição', 'Indiana Jones and the Temple of Doom', 1984),
            movieEntry('tt0097576', 'Indiana Jones e a Última Cruzada', 'Indiana Jones and the Last Crusade', 1989),
            movieEntry('tt0367882', 'Indiana Jones e o Reino da Caveira de Cristal', 'Indiana Jones and the Kingdom of the Crystal Skull', 2008),
            movieEntry('tt1462764', 'Indiana Jones e a Relíquia do Destino', 'Indiana Jones and the Dial of Destiny', 2023)
        ]
    },
    {
        id: 'rocky-creed',
        name: 'Rocky & Creed',
        subtitle: '9 Filmes Completos (1976–2023)',
        category: 'Ação & Aventura',
        icon: 'sports_mma',
        description: 'A lendária saga dos ringues de Rocky Balboa e Adonis Creed.',
        aliases: ['rocky', 'rocky balboa', 'creed', 'boxe'],
        movies: [
            movieEntry('tt0075148', 'Rocky: Um Lutador', 'Rocky', 1976),
            movieEntry('tt0079817', 'Rocky II: A Revanche', 'Rocky II', 1979),
            movieEntry('tt0084602', 'Rocky III: O Desafio Supremo', 'Rocky III', 1982),
            movieEntry('tt0089927', 'Rocky IV', 'Rocky IV', 1985),
            movieEntry('tt0100507', 'Rocky V', 'Rocky V', 1990),
            movieEntry('tt0479143', 'Rocky Balboa', 'Rocky Balboa', 2006),
            movieEntry('tt3076658', 'Creed: Nascido para Lutar', 'Creed', 2015),
            movieEntry('tt6343314', 'Creed II', 'Creed II', 2018),
            movieEntry('tt11145118', 'Creed III', 'Creed III', 2023)
        ]
    },
    {
        id: 'mad-max',
        name: 'Mad Max',
        subtitle: '5 Filmes Completos (1979–2024)',
        category: 'Ação & Aventura',
        icon: 'local_fire_department',
        description: 'Toda a saga pós-apocalíptica de George Miller, incluindo Estrada da Fúria e Furiosa.',
        aliases: ['mad max', 'estrada da furia', 'furiosa'],
        movies: [
            movieEntry('tt0079501', 'Mad Max', 'Mad Max', 1979),
            movieEntry('tt0082694', 'Mad Max 2: A Caçada Continua', 'Mad Max 2: The Road Warrior', 1981),
            movieEntry('tt0089530', 'Mad Max: Além da Cúpula do Trovão', 'Mad Max Beyond Thunderdome', 1985),
            movieEntry('tt1392190', 'Mad Max: Estrada da Fúria', 'Mad Max: Fury Road', 2015),
            movieEntry('tt12037194', 'Furiosa: Uma Saga Mad Max', 'Furiosa: A Mad Max Saga', 2024)
        ]
    },
    {
        id: 'jogos-vorazes',
        name: 'Jogos Vorazes',
        subtitle: '5 Filmes Completos (2012–2023)',
        category: 'Ação & Aventura',
        icon: 'military_tech',
        description: 'A saga completa de Panem com Katniss Everdeen e A Cantiga dos Pássaros e das Serpentes.',
        aliases: ['jogos vorazes', 'hunger games', 'katniss', 'em chamas', 'esperanca'],
        movies: [
            movieEntry('tt1392170', 'Jogos Vorazes', 'The Hunger Games', 2012),
            movieEntry('tt1951264', 'Jogos Vorazes: Em Chamas', 'The Hunger Games: Catching Fire', 2013),
            movieEntry('tt1951265', 'Jogos Vorazes: A Esperança - Parte 1', 'The Hunger Games: Mockingjay - Part 1', 2014),
            movieEntry('tt1951266', 'Jogos Vorazes: A Esperança - O Final', 'The Hunger Games: Mockingjay - Part 2', 2015),
            movieEntry('tt10545296', 'Jogos Vorazes: A Cantiga dos Pássaros e das Serpentes', 'The Hunger Games: The Ballad of Songbirds & Snakes', 2023)
        ]
    },
    {
        id: 'harry-potter',
        name: 'Harry Potter',
        subtitle: '8 Filmes Completos (2001–2011)',
        category: 'Ficção & Fantasia',
        icon: 'bolt',
        description: 'Todos os 8 filmes da saga do bruxo Harry Potter em Hogwarts.',
        aliases: ['harry potter', 'hogwarts', 'pedra filosofal', 'reliquias da morte', 'bruxo'],
        movies: [
            movieEntry('tt0241527', 'Harry Potter e a Pedra Filosofal', 'Harry Potter and the Sorcerer\'s Stone', 2001),
            movieEntry('tt0295297', 'Harry Potter e a Câmara Secreta', 'Harry Potter and the Chamber of Secrets', 2002),
            movieEntry('tt0304141', 'Harry Potter e o Prisioneiro de Azkaban', 'Harry Potter and the Prisoner of Azkaban', 2004),
            movieEntry('tt0330373', 'Harry Potter e o Cálice de Fogo', 'Harry Potter and the Goblet of Fire', 2005),
            movieEntry('tt0373889', 'Harry Potter e a Ordem da Fênix', 'Harry Potter and the Order of the Phoenix', 2007),
            movieEntry('tt0417741', 'Harry Potter e o Enigma do Príncipe', 'Harry Potter and the Half-Blood Prince', 2009),
            movieEntry('tt0926084', 'Harry Potter e as Relíquias da Morte: Parte 1', 'Harry Potter and the Deathly Hallows: Part 1', 2010),
            movieEntry('tt1201607', 'Harry Potter e as Relíquias da Morte: Parte 2', 'Harry Potter and the Deathly Hallows: Part 2', 2011)
        ]
    },
    {
        id: 'senhor-dos-aneis',
        name: 'O Senhor dos Anéis',
        subtitle: 'Trilogia Completa (2001–2003)',
        category: 'Ficção & Fantasia',
        icon: 'filter_vintage',
        description: 'A obra-prima épica da Terra-média: A Sociedade do Anel, As Duas Torres e O Retorno do Rei.',
        aliases: ['senhor dos aneis', 'senhor dos anéis', 'lord of the rings', 'frodo', 'gandalf', 'terra media'],
        movies: [
            movieEntry('tt0120737', 'O Senhor dos Anéis: A Sociedade do Anel', 'The Lord of the Rings: The Fellowship of the Ring', 2001),
            movieEntry('tt0167261', 'O Senhor dos Anéis: As Duas Torres', 'The Lord of the Rings: The Two Towers', 2002),
            movieEntry('tt0167260', 'O Senhor dos Anéis: O Retorno do Rei', 'The Lord of the Rings: The Return of the King', 2003)
        ]
    },
    {
        id: 'hobbit',
        name: 'O Hobbit',
        subtitle: 'Trilogia Completa (2012–2014)',
        category: 'Ficção & Fantasia',
        icon: 'filter_vintage',
        description: 'A jornada de Bilbo Bolseiro e os anões até a Montanha Solitária.',
        aliases: ['hobbit', 'o hobbit', 'the hobbit', 'bilbo', 'smaug'],
        movies: [
            movieEntry('tt0903624', 'O Hobbit: Uma Jornada Inesperada', 'The Hobbit: An Unexpected Journey', 2012),
            movieEntry('tt1170358', 'O Hobbit: A Desolação de Smaug', 'The Hobbit: The Desolation of Smaug', 2013),
            movieEntry('tt2310332', 'O Hobbit: A Batalha dos Cinco Exércitos', 'The Hobbit: The Battle of the Five Armies', 2014)
        ]
    },
    {
        id: 'star-wars',
        name: 'Star Wars: Saga Skywalker',
        subtitle: 'Episódios I ao IX (1977–2019)',
        category: 'Ficção & Fantasia',
        icon: 'flare',
        description: 'Todos os 9 episódios principais da Saga Skywalker em ordem cronológica da história.',
        aliases: ['star wars', 'guerra nas estrelas', 'skywalker', 'darth vader', 'jedi'],
        movies: [
            movieEntry('tt0120915', 'Star Wars: Episódio I - A Ameaça Fantasma', 'Star Wars: Episode I - The Phantom Menace', 1999),
            movieEntry('tt0121765', 'Star Wars: Episódio II - Ataque dos Clones', 'Star Wars: Episode II - Attack of the Clones', 2002),
            movieEntry('tt0121766', 'Star Wars: Episódio III - A Vingança dos Sith', 'Star Wars: Episode III - Revenge of the Sith', 2005),
            movieEntry('tt0076759', 'Star Wars: Episódio IV - Uma Nova Esperança', 'Star Wars: Episode IV - A New Hope', 1977),
            movieEntry('tt0080684', 'Star Wars: Episódio V - O Império Contra-Ataca', 'Star Wars: Episode V - The Empire Strikes Back', 1980),
            movieEntry('tt0086190', 'Star Wars: Episódio VI - O Retorno de Jedi', 'Star Wars: Episode VI - Return of the Jedi', 1983),
            movieEntry('tt2488496', 'Star Wars: O Despertar da Força', 'Star Wars: Episode VII - The Force Awakens', 2015),
            movieEntry('tt2527336', 'Star Wars: Os Últimos Jedi', 'Star Wars: Episode VIII - The Last Jedi', 2017),
            movieEntry('tt2527338', 'Star Wars: A Ascensão Skywalker', 'Star Wars: Episode IX - The Rise of Skywalker', 2019)
        ]
    },
    {
        id: 'transformers',
        name: 'Transformers',
        subtitle: '7 Filmes Completos (2007–2023)',
        category: 'Ficção & Fantasia',
        icon: 'smart_toy',
        description: 'A batalha entre Autobots e Decepticons, incluindo Bumblebee e O Despertar das Feras.',
        aliases: ['transformers', 'optimus prime', 'bumblebee', 'autobots'],
        movies: [
            movieEntry('tt0418279', 'Transformers', 'Transformers', 2007),
            movieEntry('tt1055369', 'Transformers: A Vingança dos Derrotados', 'Transformers: Revenge of the Fallen', 2009),
            movieEntry('tt1399103', 'Transformers: O Lado Oculto da Lua', 'Transformers: Dark of the Moon', 2011),
            movieEntry('tt2109248', 'Transformers: A Era da Extinção', 'Transformers: Age of Extinction', 2014),
            movieEntry('tt3371366', 'Transformers: O Último Cavaleiro', 'Transformers: The Last Knight', 2017),
            movieEntry('tt4701182', 'Bumblebee', 'Bumblebee', 2018),
            movieEntry('tt5090568', 'Transformers: O Despertar das Feras', 'Transformers: Rise of the Beasts', 2023)
        ]
    },
    {
        id: 'jurassic-park',
        name: 'Jurassic Park & Jurassic World',
        subtitle: '6 Filmes Completos (1993–2022)',
        category: 'Ficção & Fantasia',
        icon: 'nature',
        description: 'Toda a franquia dos dinossauros desde o clássico Jurassic Park até Jurassic World: Domínio.',
        aliases: ['jurassic park', 'jurassic world', 'dinossauros', 'parque dos dinossauros'],
        movies: [
            movieEntry('tt0107290', 'Jurassic Park: O Parque dos Dinossauros', 'Jurassic Park', 1993),
            movieEntry('tt0119567', 'O Mundo Perdido: Jurassic Park', 'The Lost World: Jurassic Park', 1997),
            movieEntry('tt0163025', 'Jurassic Park III', 'Jurassic Park III', 2001),
            movieEntry('tt0369610', 'Jurassic World: O Mundo dos Dinossauros', 'Jurassic World', 2015),
            movieEntry('tt4881806', 'Jurassic World: Reino Ameaçado', 'Jurassic World: Fallen Kingdom', 2018),
            movieEntry('tt8041270', 'Jurassic World: Domínio', 'Jurassic World Dominion', 2022)
        ]
    },
    {
        id: 'matrix',
        name: 'Matrix',
        subtitle: 'Quadrilogia Completa (1999–2021)',
        category: 'Ficção & Fantasia',
        icon: 'terminal',
        description: 'A trilogia clássica de Neo e Trinity mais Matrix Resurrections.',
        aliases: ['matrix', 'the matrix', 'neo', 'morpheus', 'resurrections'],
        movies: [
            movieEntry('tt0133093', 'Matrix', 'The Matrix', 1999),
            movieEntry('tt0234215', 'Matrix Reloaded', 'The Matrix Reloaded', 2003),
            movieEntry('tt0242653', 'Matrix Revolutions', 'The Matrix Revolutions', 2003),
            movieEntry('tt10838180', 'Matrix Resurrections', 'The Matrix Resurrections', 2021)
        ]
    },
    {
        id: 'planeta-dos-macacos',
        name: 'Planeta dos Macacos',
        subtitle: 'Saga Moderna (2011–2024)',
        category: 'Ficção & Fantasia',
        icon: 'nature_people',
        description: 'A saga moderna completa de César e o Novo Reino.',
        aliases: ['planeta dos macacos', 'planet of the apes', 'cesar'],
        movies: [
            movieEntry('tt1318514', 'Planeta dos Macacos: A Origem', 'Rise of the Planet of the Apes', 2011),
            movieEntry('tt2103281', 'Planeta dos Macacos: O Confronto', 'Dawn of the Planet of the Apes', 2014),
            movieEntry('tt3450958', 'Planeta dos Macacos: A Guerra', 'War for the Planet of the Apes', 2017),
            movieEntry('tt11389872', 'Planeta dos Macacos: O Reinado', 'Kingdom of the Planet of the Apes', 2024)
        ]
    },
    {
        id: 'de-volta-para-o-futuro',
        name: 'De Volta para o Futuro',
        subtitle: 'Trilogia Completa (1985–1990)',
        category: 'Ficção & Fantasia',
        icon: 'schedule',
        description: 'A clássica trilogia de viagens no tempo de Marty McFly e Doc Brown.',
        aliases: ['de volta para o futuro', 'back to the future', 'delorean', 'marty mcfly'],
        movies: [
            movieEntry('tt0088763', 'De Volta para o Futuro', 'Back to the Future', 1985),
            movieEntry('tt0096874', 'De Volta para o Futuro II', 'Back to the Future Part II', 1989),
            movieEntry('tt0099088', 'De Volta para o Futuro III', 'Back to the Future Part III', 1990)
        ]
    },
    {
        id: 'exterminador-do-futuro',
        name: 'O Exterminador do Futuro',
        subtitle: '6 Filmes Completos (1984–2019)',
        category: 'Ficção & Fantasia',
        icon: 'precision_manufacturing',
        description: 'A guerra entre a humanidade e a Skynet em toda a franquia Terminator.',
        aliases: ['exterminador do futuro', 'terminator', 'skynet', 'schwarzenegger'],
        movies: [
            movieEntry('tt0088247', 'O Exterminador do Futuro', 'The Terminator', 1984),
            movieEntry('tt0103064', 'O Exterminador do Futuro 2: O Julgamento Final', 'Terminator 2: Judgment Day', 1991),
            movieEntry('tt0181852', 'O Exterminador do Futuro 3: A Rebelião das Máquinas', 'Terminator 3: Rise of the Machines', 2003),
            movieEntry('tt0438488', 'O Exterminador do Futuro: A Salvação', 'Terminator Salvation', 2009),
            movieEntry('tt1340138', 'O Exterminador do Futuro: Gênesis', 'Terminator Genisys', 2015),
            movieEntry('tt6450804', 'O Exterminador do Futuro: Destino Sombrio', 'Terminator: Dark Fate', 2019)
        ]
    },
    {
        id: 'avatar',
        name: 'Avatar',
        subtitle: 'Saga Pandora (2009–2022)',
        category: 'Ficção & Fantasia',
        icon: 'water_drop',
        description: 'Os épicos de James Cameron em Pandora.',
        aliases: ['avatar', 'pandora', 'caminho da agua'],
        movies: [
            movieEntry('tt0499549', 'Avatar', 'Avatar', 2009),
            movieEntry('tt1630029', 'Avatar: O Caminho da Água', 'Avatar: The Way of Water', 2022)
        ]
    },
    {
        id: 'duna',
        name: 'Duna',
        subtitle: 'Saga Arrakis (2021–2024)',
        category: 'Ficção & Fantasia',
        icon: 'terrain',
        description: 'Os dois capítulos monumentais de Duna dirigidos por Denis Villeneuve.',
        aliases: ['duna', 'dune', 'paul atreides', 'arrakis'],
        movies: [
            movieEntry('tt1160419', 'Duna', 'Dune', 2021),
            movieEntry('tt15239678', 'Duna: Parte Dois', 'Dune: Part Two', 2024)
        ]
    },
    {
        id: 'crepusculo',
        name: 'A Saga Crepúsculo',
        subtitle: '5 Filmes Completos (2008–2012)',
        category: 'Ficção & Fantasia',
        icon: 'nights_stay',
        description: 'Todos os 5 filmes da história de Bella, Edward e Jacob.',
        aliases: ['crepusculo', 'crepúsculo', 'twilight', 'lua nova', 'eclipse', 'amanhecer'],
        movies: [
            movieEntry('tt1099212', 'Crepúsculo', 'Twilight', 2008),
            movieEntry('tt1259571', 'A Saga Crepúsculo: Lua Nova', 'The Twilight Saga: New Moon', 2009),
            movieEntry('tt1325004', 'A Saga Crepúsculo: Eclipse', 'The Twilight Saga: Eclipse', 2010),
            movieEntry('tt1324999', 'A Saga Crepúsculo: Amanhecer - Parte 1', 'The Twilight Saga: Breaking Dawn - Part 1', 2011),
            movieEntry('tt1673434', 'A Saga Crepúsculo: Amanhecer - Parte 2', 'The Twilight Saga: Breaking Dawn - Part 2', 2012)
        ]
    },
    {
        id: 'toy-story',
        name: 'Toy Story',
        subtitle: 'Quadrilogia Completa (1995–2019)',
        category: 'Animação & Família',
        icon: 'smart_toy',
        description: 'As aventuras completas de Woody, Buzz Lightyear e toda a turma.',
        aliases: ['toy story', 'woody', 'buzz lightyear', 'pixar'],
        movies: [
            movieEntry('tt0114709', 'Toy Story: Um Mundo de Aventuras', 'Toy Story', 1995),
            movieEntry('tt0120363', 'Toy Story 2', 'Toy Story 2', 1999),
            movieEntry('tt0435761', 'Toy Story 3', 'Toy Story 3', 2010),
            movieEntry('tt1979376', 'Toy Story 4', 'Toy Story 4', 2019)
        ]
    },
    {
        id: 'shrek',
        name: 'Shrek',
        subtitle: 'Quadrilogia Completa (2001–2010)',
        category: 'Animação & Família',
        icon: 'eco',
        description: 'Todos os filmes do ogro mais querido de Tão Tão Distante.',
        aliases: ['shrek', 'burro', 'fiona', 'dreamworks'],
        movies: [
            movieEntry('tt0126029', 'Shrek', 'Shrek', 2001),
            movieEntry('tt0298148', 'Shrek 2', 'Shrek 2', 2004),
            movieEntry('tt0413267', 'Shrek Terceiro', 'Shrek the Third', 2007),
            movieEntry('tt0892791', 'Shrek Para Sempre', 'Shrek Forever After', 2010)
        ]
    },
    {
        id: 'carros',
        name: 'Carros',
        subtitle: 'Trilogia Completa (2006–2017)',
        category: 'Animação & Família',
        icon: 'directions_car',
        description: 'A trilogia completa de Relâmpago McQueen e Mate.',
        aliases: ['carros', 'cars', 'relampago mcqueen', 'pixar'],
        movies: [
            movieEntry('tt0317219', 'Carros', 'Cars', 2006),
            movieEntry('tt1216475', 'Carros 2', 'Cars 2', 2011),
            movieEntry('tt3606752', 'Carros 3', 'Cars 3', 2017)
        ]
    },
    {
        id: 'meu-malvado-favorito',
        name: 'Meu Malvado Favorito & Minions',
        subtitle: '6 Filmes Completos (2010–2024)',
        category: 'Animação & Família',
        icon: 'mood',
        description: 'Toda a coleção de Gru, suas filhas e os hilários Minions.',
        aliases: ['meu malvado favorito', 'despicable me', 'minions', 'gru'],
        movies: [
            movieEntry('tt1323594', 'Meu Malvado Favorito', 'Despicable Me', 2010),
            movieEntry('tt1690953', 'Meu Malvado Favorito 2', 'Despicable Me 2', 2013),
            movieEntry('tt2293640', 'Minions', 'Minions', 2015),
            movieEntry('tt3469046', 'Meu Malvado Favorito 3', 'Despicable Me 3', 2017),
            movieEntry('tt5113044', 'Minions 2: A Origem de Gru', 'Minions: The Rise of Gru', 2022),
            movieEntry('tt7510222', 'Meu Malvado Favorito 4', 'Despicable Me 4', 2024)
        ]
    },
    {
        id: 'como-treinar-o-seu-dragao',
        name: 'Como Treinar o Seu Dragão',
        subtitle: 'Trilogia Completa (2010–2019)',
        category: 'Animação & Família',
        icon: 'flight',
        description: 'A trilogia emocionante de Soluço e Banguela.',
        aliases: ['como treinar o seu dragao', 'como treinar seu dragão', 'how to train your dragon', 'banguela'],
        movies: [
            movieEntry('tt0892769', 'Como Treinar o Seu Dragão', 'How to Train Your Dragon', 2010),
            movieEntry('tt1646971', 'Como Treinar o Seu Dragão 2', 'How to Train Your Dragon 2', 2014),
            movieEntry('tt2386490', 'Como Treinar o Seu Dragão 3', 'How to Train Your Dragon: The Hidden World', 2019)
        ]
    },
    {
        id: 'kung-fu-panda',
        name: 'Kung Fu Panda',
        subtitle: 'Quadrilogia Completa (2008–2024)',
        category: 'Animação & Família',
        icon: 'sports_kabaddi',
        description: 'Todas as jornadas do Dragão Guerreiro Po.',
        aliases: ['kung fu panda', 'po', 'dragao guerreiro'],
        movies: [
            movieEntry('tt0441773', 'Kung Fu Panda', 'Kung Fu Panda', 2008),
            movieEntry('tt1302011', 'Kung Fu Panda 2', 'Kung Fu Panda 2', 2011),
            movieEntry('tt2267968', 'Kung Fu Panda 3', 'Kung Fu Panda 3', 2016),
            movieEntry('tt21692408', 'Kung Fu Panda 4', 'Kung Fu Panda 4', 2024)
        ]
    },
    {
        id: 'era-do-gelo',
        name: 'A Era do Gelo',
        subtitle: '5 Filmes Completos (2002–2016)',
        category: 'Animação & Família',
        icon: 'ac_unit',
        description: 'Todas as aventuras pré-históricas de Manny, Sid, Diego e Scrat.',
        aliases: ['era do gelo', 'a era do gelo', 'ice age', 'sid', 'scrat'],
        movies: [
            movieEntry('tt0268380', 'A Era do Gelo', 'Ice Age', 2002),
            movieEntry('tt0438097', 'A Era do Gelo 2', 'Ice Age: The Meltdown', 2006),
            movieEntry('tt1080016', 'A Era do Gelo 3', 'Ice Age: Dawn of the Dinosaurs', 2009),
            movieEntry('tt1667889', 'A Era do Gelo 4', 'Ice Age: Continental Drift', 2012),
            movieEntry('tt3416828', 'A Era do Gelo: O Big Bang', 'Ice Age: Collision Course', 2016)
        ]
    },
    {
        id: 'os-incriveis',
        name: 'Os Incríveis',
        subtitle: 'Coleção Completa (2004–2018)',
        category: 'Animação & Família',
        icon: 'flash_on',
        description: 'As aventuras da família Pêra em combate ao crime.',
        aliases: ['os incriveis', 'os incríveis', 'incredibles', 'pixar'],
        movies: [
            movieEntry('tt0317705', 'Os Incríveis', 'The Incredibles', 2004),
            movieEntry('tt3606756', 'Os Incríveis 2', 'Incredibles 2', 2018)
        ]
    },
    {
        id: 'sonic',
        name: 'Sonic: O Filme',
        subtitle: 'Trilogia Completa (2020–2024)',
        category: 'Animação & Família',
        icon: 'bolt',
        description: 'Os três filmes de Sonic com Tails, Knuckles, Shadow e Dr. Robotnik.',
        aliases: ['sonic', 'sonic o filme', 'tails', 'knuckles', 'shadow'],
        movies: [
            movieEntry('tt3794354', 'Sonic: O Filme', 'Sonic the Hedgehog', 2020),
            movieEntry('tt12412888', 'Sonic 2: O Filme', 'Sonic the Hedgehog 2', 2022),
            movieEntry('tt18259086', 'Sonic 3: O Filme', 'Sonic the Hedgehog 3', 2024)
        ]
    },
    {
        id: 'invocacao-do-mal',
        name: 'Invocação do Mal',
        subtitle: 'Trilogia Ed & Lorraine Warren (2013–2021)',
        category: 'Terror & Suspense',
        icon: 'psychology',
        description: 'Os casos reais mais assustadores investigados por Ed e Lorraine Warren.',
        aliases: ['invocacao do mal', 'invocação do mal', 'the conjuring', 'conjuring', 'warren'],
        movies: [
            movieEntry('tt1457767', 'Invocação do Mal', 'The Conjuring', 2013),
            movieEntry('tt3065204', 'Invocação do Mal 2', 'The Conjuring 2', 2016),
            movieEntry('tt7069210', 'Invocação do Mal 3: A Ordem do Demônio', 'The Conjuring: The Devil Made Me Do It', 2021)
        ]
    },
    {
        id: 'panico',
        name: 'Pânico',
        subtitle: '6 Filmes Completos (1996–2023)',
        category: 'Terror & Suspense',
        icon: 'warning',
        description: 'A franquia clássica do Ghostface completa do 1 ao 6.',
        aliases: ['panico', 'pânico', 'scream', 'ghostface'],
        movies: [
            movieEntry('tt0117571', 'Pânico', 'Scream', 1996),
            movieEntry('tt0120082', 'Pânico 2', 'Scream 2', 1997),
            movieEntry('tt0134084', 'Pânico 3', 'Scream 3', 2000),
            movieEntry('tt1262416', 'Pânico 4', 'Scream 4', 2011),
            movieEntry('tt11245972', 'Pânico 5', 'Scream', 2022),
            movieEntry('tt17663992', 'Pânico VI', 'Scream VI', 2023)
        ]
    },
    {
        id: 'resident-evil',
        name: 'Resident Evil',
        subtitle: '6 Filmes Completos (2002–2016)',
        category: 'Terror & Suspense',
        icon: 'warning',
        description: 'Toda a saga cinematográfica de Alice contra a Umbrella Corporation.',
        aliases: ['resident evil', 'umbrella', 'alice'],
        movies: [
            movieEntry('tt0120804', 'Resident Evil: O Hóspede Maldito', 'Resident Evil', 2002),
            movieEntry('tt0318627', 'Resident Evil 2: Apocalipse', 'Resident Evil: Apocalypse', 2004),
            movieEntry('tt0432021', 'Resident Evil 3: A Extinção', 'Resident Evil: Extinction', 2007),
            movieEntry('tt1220634', 'Resident Evil 4: Recomeço', 'Resident Evil: Afterlife', 2010),
            movieEntry('tt1855325', 'Resident Evil 5: Retribuição', 'Resident Evil: Retribution', 2012),
            movieEntry('tt2592614', 'Resident Evil 6: O Capítulo Final', 'Resident Evil: The Final Chapter', 2016)
        ]
    }
];

const franchiseByIdMap = new Map(FRANCHISES_CATALOG.map(f => [f.id, f]));

export function normalizeText(str) {
    if (!str) return '';
    return String(str)
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^\w\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function fetchJsonSimple(url, timeoutMs = 6000) {
    return new Promise((resolve) => {
        const lib = url.startsWith('https') ? https : http;
        const req = lib.get(url, { headers: { 'User-Agent': 'Mozilla/5.0 CinelarTV/2.0' } }, (res) => {
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                return fetchJsonSimple(res.headers.location, timeoutMs).then(resolve);
            }
            if (res.statusCode !== 200) {
                res.resume();
                return resolve(null);
            }
            let data = '';
            res.on('data', chunk => { data += chunk; });
            res.on('end', () => {
                try {
                    resolve(JSON.parse(data));
                } catch {
                    resolve(null);
                }
            });
        });
        req.on('error', () => resolve(null));
        req.setTimeout(timeoutMs, () => {
            req.destroy();
            resolve(null);
        });
    });
}

export function getAllFranchises() {
    return FRANCHISES_CATALOG;
}

export function getFranchiseById(id) {
    if (!id) return null;
    return franchiseByIdMap.get(String(id).trim()) || null;
}

export function searchFranchises(query) {
    const normQ = normalizeText(query);
    if (!normQ) return FRANCHISES_CATALOG;

    const tokens = normQ.split(' ').filter(t => t.length >= 2);
    const scored = [];

    for (const f of FRANCHISES_CATALOG) {
        const nameNorm = normalizeText(f.name);
        const subNorm = normalizeText(f.subtitle);
        const catNorm = normalizeText(f.category);
        const aliasesNorm = (f.aliases || []).map(normalizeText);
        const movieTitlesNorm = (f.movies || []).flatMap(m => [normalizeText(m.title), normalizeText(m.originalTitle)]);

        let score = 0;
        if (nameNorm === normQ) score += 1000;
        else if (nameNorm.includes(normQ)) score += 600;
        else if (aliasesNorm.some(a => a === normQ)) score += 550;
        else if (aliasesNorm.some(a => a.includes(normQ))) score += 450;
        else if (movieTitlesNorm.some(t => t.includes(normQ))) score += 320;
        else if (subNorm.includes(normQ) || catNorm.includes(normQ)) score += 200;
        else if (tokens.length > 0) {
            const haystack = [nameNorm, subNorm, catNorm, ...aliasesNorm, ...movieTitlesNorm].join(' ');
            const matchedTokens = tokens.filter(t => haystack.includes(t));
            if (matchedTokens.length === tokens.length) {
                score += 180 + matchedTokens.length * 30;
            }
        }

        if (score > 0) {
            scored.push({ franchise: f, score });
        }
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.map(s => s.franchise);
}

const dynamicFranchiseCache = new Map();

/**
 * Tenta descobrir uma coleção via TMDB (quando TMDB_API_KEY está configurada).
 */
async function findTmdbCollection(imdbId) {
    const apiKey = (process.env.TMDB_API_KEY || '').trim();
    if (!apiKey || !imdbId || !imdbId.startsWith('tt')) return null;

    try {
        const findData = await fetchJsonSimple(
            `https://api.themoviedb.org/3/find/${encodeURIComponent(imdbId)}?api_key=${encodeURIComponent(apiKey)}&external_source=imdb_id&language=pt-BR`
        );
        const movie = findData?.movie_results?.[0];
        if (!movie?.id) return null;

        const details = await fetchJsonSimple(
            `https://api.themoviedb.org/3/movie/${movie.id}?api_key=${encodeURIComponent(apiKey)}&language=pt-BR`
        );
        const colId = details?.belongs_to_collection?.id;
        if (!colId) return null;

        const col = await fetchJsonSimple(
            `https://api.themoviedb.org/3/collection/${colId}?api_key=${encodeURIComponent(apiKey)}&language=pt-BR`
        );
        const parts = Array.isArray(col?.parts) ? col.parts : [];
        if (parts.length < 2) return null;

        const resolvedMovies = await Promise.all(parts.map(async (p) => {
            const ext = await fetchJsonSimple(
                `https://api.themoviedb.org/3/movie/${p.id}/external_ids?api_key=${encodeURIComponent(apiKey)}`
            );
            const partImdb = ext?.imdb_id;
            if (!partImdb) return null;
            const year = p.release_date ? parseInt(p.release_date.slice(0, 4), 10) : null;
            return {
                imdbId: partImdb,
                id: partImdb,
                title: (p.title || p.original_title || '').trim(),
                originalTitle: (p.original_title || p.title || '').trim(),
                year,
                poster: p.poster_path ? `https://image.tmdb.org/t/p/w500${p.poster_path}` : `https://images.metahub.space/poster/medium/${partImdb}/img`,
                backdrop: p.backdrop_path ? `https://image.tmdb.org/t/p/w1280${p.backdrop_path}` : `https://images.metahub.space/background/medium/${partImdb}/img`
            };
        }));

        const movies = resolvedMovies
            .filter(Boolean)
            .sort((a, b) => (a.year || 9999) - (b.year || 9999));

        if (movies.length < 2) return null;

        const cleanColName = String(col.name || 'Coleção')
            .replace(/\s*[-–—]\s*Cole[çc][ãa]o$/i, '')
            .replace(/\s+Collection$/i, '')
            .trim();

        return {
            id: `tmdb-col-${colId}`,
            name: cleanColName,
            subtitle: `${movies.length} Filmes Completos`,
            category: 'Coleção',
            icon: 'collections_bookmark',
            description: (col.overview || `Coleção completa de ${cleanColName}.`).trim(),
            aliases: [normalizeText(cleanColName)],
            isDynamic: true,
            movies
        };
    } catch {
        return null;
    }
}

/**
 * Fallback sem chave de API: agrupa sequências via catálogo local SQLite + Cinemeta
 * quando um filme não está no catálogo curado (ex: Crepúsculo/Rocky/etc. ou novas sagas).
 */
async function findDynamicSequelFranchise({ imdbId, title, originalTitle }) {
    const rawTitle = (originalTitle || title || '').trim();
    if (!rawTitle || rawTitle.length < 3) return null;

    // Extrai o radical da franquia removendo sufixos de sequência (ex: "Bad Boys II" -> "Bad Boys")
    const stem = rawTitle
        .replace(/:\s+.*$/, '')
        .replace(/\s+(?:part|parte|chapter|cap[íi]tulo|vol\.?|volume)\s*[0-9ivx]+.*$/i, '')
        .replace(/\s+(?:[2-9]|10|ii|iii|iv|v|vi|vii|viii)\b.*$/i, '')
        .trim();

    const normStem = normalizeText(stem);
    if (!normStem || normStem.length < 4) return null;

    const candidates = new Map();
    const addCandidate = (item) => {
        const id = item?.imdb_id || item?.imdbId;
        const name = (item?.title || item?.name || '').trim();
        const orig = (item?.original_title || item?.originalTitle || name).trim();
        if (!id || !String(id).startsWith('tt') || !name) return;

        const normName = normalizeText(name);
        const normOrig = normalizeText(orig);
        const matchesPrefix = normName.startsWith(normStem) || normOrig.startsWith(normStem);
        if (!matchesPrefix) return;

        // Exige que o título seja exatamente o radical ou seguido de número/subtítulo/espaço
        const remainderOk = (s) => {
            if (!s.startsWith(normStem)) return false;
            const rest = s.slice(normStem.length).trim();
            if (!rest) return true;
            return /^([0-9]+|i+|iv|v|vi+|part|parte|chapter|returns|forever|begins|origins|reloaded|revolutions|resurrections)\b/.test(rest)
                || normName === normStem
                || /^[a-z0-9]/.test(rest) && s.includes(' ');
        };

        if (!remainderOk(normName) && !remainderOk(normOrig)) return;

        const year = parseInt(item.releaseInfo || item.year, 10) || null;
        if (!candidates.has(id)) {
            candidates.set(id, {
                imdbId: id,
                id,
                title: name,
                originalTitle: orig,
                year,
                poster: item.poster || `https://images.metahub.space/poster/medium/${id}/img`,
                backdrop: item.backdrop || item.background || `https://images.metahub.space/background/medium/${id}/img`
            });
        }
    };

    try {
        const dbRes = searchCatalog({ q: stem, limit: 20 });
        (dbRes?.movies || []).forEach(addCandidate);
    } catch (_) {}

    try {
        const cinemeta = await fetchJsonSimple(
            `https://v3-cinemeta.strem.io/catalog/movie/top/search=${encodeURIComponent(stem)}.json`,
            5000
        );
        (cinemeta?.metas || []).forEach(addCandidate);
    } catch (_) {}

    const list = Array.from(candidates.values())
        .filter(m => m.year && m.poster)
        .sort((a, b) => (a.year || 9999) - (b.year || 9999));

    if (list.length < 2) return null;
    if (imdbId && !list.some(m => m.imdbId === imdbId)) return null;

    return {
        id: `dynamic-${normStem.replace(/\s+/g, '-')}`,
        name: stem,
        subtitle: `${list.length} Filmes Relacionados`,
        category: 'Coleção',
        icon: 'collections_bookmark',
        description: `Coleção de filmes da franquia ${stem}.`,
        aliases: [normStem],
        isDynamic: true,
        movies: list.slice(0, 12)
    };
}

/**
 * Encontra a franquia principal (e franquias relacionadas, como Saga do Infinito) para um filme.
 */
export async function findFranchiseForMovie({ imdbId = '', title = '', originalTitle = '' } = {}) {
    const cleanImdb = String(imdbId || '').trim().toLowerCase();
    const cacheKey = `${cleanImdb}|${normalizeText(title)}|${normalizeText(originalTitle)}`;
    if (dynamicFranchiseCache.has(cacheKey)) {
        return dynamicFranchiseCache.get(cacheKey);
    }

    // 1. Correspondência exata por IMDb ID no catálogo curado
    if (cleanImdb && cleanImdb.startsWith('tt')) {
        const matches = FRANCHISES_CATALOG.filter(f =>
            f.movies.some(m => m.imdbId.toLowerCase() === cleanImdb)
        );
        if (matches.length > 0) {
            // Prioriza a franquia específica do herói (ex: Homem de Ferro) em vez da mega-coleção MCU
            const primary = matches.find(f => f.id !== 'universo-marvel') || matches[0];
            const relatedFranchises = matches.filter(f => f.id !== primary.id);
            const result = { franchise: primary, relatedFranchises };
            dynamicFranchiseCache.set(cacheKey, result);
            return result;
        }
    }

    // 2. Correspondência por título exato/normalizado nas franquias curadas
    const normTitle = normalizeText(title);
    const normOrig = normalizeText(originalTitle);
    if (normTitle || normOrig) {
        const matches = FRANCHISES_CATALOG.filter(f =>
            f.movies.some(m => {
                const mt = normalizeText(m.title);
                const mo = normalizeText(m.originalTitle);
                return (normTitle && (mt === normTitle || mo === normTitle))
                    || (normOrig && (mt === normOrig || mo === normOrig));
            })
        );
        if (matches.length > 0) {
            const primary = matches.find(f => f.id !== 'universo-marvel') || matches[0];
            const relatedFranchises = matches.filter(f => f.id !== primary.id);
            const result = { franchise: primary, relatedFranchises };
            dynamicFranchiseCache.set(cacheKey, result);
            return result;
        }
    }

    // 3. Fallback via TMDB Collection (se TMDB_API_KEY estiver configurada)
    if (cleanImdb && cleanImdb.startsWith('tt')) {
        const tmdbCol = await findTmdbCollection(cleanImdb);
        if (tmdbCol) {
            const result = { franchise: tmdbCol, relatedFranchises: [] };
            dynamicFranchiseCache.set(cacheKey, result);
            return result;
        }
    }

    // 4. Fallback via busca dinâmica no catálogo + Cinemeta
    const dynamicCol = await findDynamicSequelFranchise({ imdbId: cleanImdb, title, originalTitle });
    const result = dynamicCol ? { franchise: dynamicCol, relatedFranchises: [] } : { franchise: null, relatedFranchises: [] };
    dynamicFranchiseCache.set(cacheKey, result);
    return result;
}

/* ============================================================================
   PARSING E SELEÇÃO INTELIGENTE DE TORRENTS PARA FILMES E FRANQUIAS
   ============================================================================ */

export function isTorrentPortuguese(s) {
    const name = s.name || '';
    const title = s.title || '';
    const filename = s.behaviorHints?.filename || '';
    const full = `${name} ${title} ${filename}`;

    const isBrTracker = /(?:\u2699\uFE0F|\u2699)?\s*(Comando|BluDV|Lapumia|Vizer|MegaFilmes|BaixarFilme|ThePirateFilmes|StarckFilmes)/i.test(full);
    const hasPtFlag = /(?:\uD83C\uDDE7\uD83C\uDDF7|\uD83C\uDDF5\uD83C\uDDF9)/.test(full);
    const hasPtWord = /dublado|áudio dublado|audio dublado|nacional|portuguese|português|portugues|brazilian|brasil|\bpt-br\b|\bptbr\b|\bpt-pt\b|\blegenda\b|\blegendado\b/i.test(full);

    const isDualAudio = /dual[\s\-\.]*audio|dual[\s\-\.]*áudio|\bdual\b/i.test(full);
    if (isDualAudio && (hasPtFlag || hasPtWord || isBrTracker)) {
        return { isPt: true, isDubbed: true };
    }

    if (isBrTracker) {
        return { isPt: true, isDubbed: /dublado|dual/i.test(full) };
    }

    if (hasPtFlag || hasPtWord) {
        if (/hindi|telugu|tamil|rutracker/i.test(full) && !hasPtFlag && !/dublado/i.test(full)) {
            return { isPt: false, isDubbed: false };
        }
        const isDubbed = /dublado|áudio dublado|audio dublado|nacional/i.test(full) || isDualAudio;
        return { isPt: true, isDubbed };
    }

    return { isPt: false, isDubbed: false };
}

export function isTorrentCam(fullText) {
    return /\b(cam|hdcam|camrip|telesync|ts|telecine|tc|screener|scr|dvdscr)\b/i.test(fullText);
}

export function detectTorrentQuality(fullText) {
    if (isTorrentCam(fullText)) return 'HDCAM (Cinema)';
    if (/\b(4k|2160p|uhd)\b/i.test(fullText)) return '4K UHD';
    if (/\b(1080p|fhd|full[\s\-\.]*hd)\b/i.test(fullText)) return '1080p Full HD';
    if (/\b(720p|hd)\b/i.test(fullText)) return '720p HD';
    if (/\b(480p|sd|dvdrip)\b/i.test(fullText)) return '480p SD';
    return '1080p Full HD';
}

function parseSizeToGB(sizeStr) {
    if (!sizeStr) return null;
    const m = String(sizeStr).match(/([\d\.]+)\s*([GMK]B)/i);
    if (!m) return null;
    const val = parseFloat(m[1]);
    if (!Number.isFinite(val)) return null;
    const unit = m[2].toUpperCase();
    if (unit === 'GB') return val;
    if (unit === 'MB') return val / 1024;
    if (unit === 'KB') return val / (1024 * 1024);
    return null;
}

const STOPWORDS = new Set([
    'the', 'and', 'for', 'with', 'from', 'into', 'part', 'parte', 'chapter',
    'dos', 'das', 'para', 'com', 'uma', 'uns', 'umas', 'por', 'filme', 'movie'
]);

function extractSignificantWords(str) {
    return normalizeText(str)
        .split(' ')
        .filter(w => w.length >= 3 && !STOPWORDS.has(w));
}

/**
 * Ranqueia e seleciona o melhor torrent individual para um filme de uma franquia,
 * evitando falsos positivos de séries, packs multi-filme e gravações CAM.
 */
export function rankFranchiseMovieStreams(rawStreams = [], {
    title = '',
    originalTitle = '',
    year = null,
    preferredQuality = '1080p',
    audioPreference = 'pt-br',
    excludeHashes = null,
    buildMagnetFn
} = {}) {
    if (!Array.isArray(rawStreams) || rawStreams.length === 0) return [];

    const targetWords = new Set([
        ...extractSignificantWords(title),
        ...extractSignificantWords(originalTitle)
    ]);

    const seenHashes = new Set();
    const candidates = [];

    for (const s of rawStreams) {
        if (!s || !s.infoHash) continue;
        const hash = String(s.infoHash).toLowerCase();
        if (seenHashes.has(hash)) continue;
        if (excludeHashes && excludeHashes.has(hash)) continue;
        seenHashes.add(hash);

        const rawTitle = s.title || '';
        const rawName = s.name || '';
        const fullText = `${rawName} ${rawTitle}`;
        const lines = rawTitle.split('\n').map(l => l.trim()).filter(Boolean);
        const firstLine = lines[0] || '';
        const filename = s.behaviorHints?.filename || firstLine;
        const fileIdx = typeof s.fileIdx === 'number' ? s.fileIdx : undefined;

        const { isPt, isDubbed } = isTorrentPortuguese(s);
        const isCam = isTorrentCam(fullText);
        const quality = detectTorrentQuality(fullText);

        const seedsMatch = rawTitle.match(/\uD83D\uDC64\s*(\d+)/)
            || rawTitle.match(/\b(?:seeds?|seeders?|peers?)\s*:?\s*(\d+)\b/i);
        const seeders = seedsMatch ? parseInt(seedsMatch[1], 10) : 0;

        const sizeMatch = rawTitle.match(/\uD83D\uDCBE\s*([\d.]+\s*[GMKT]B)/i)
            || rawTitle.match(/(\d+(?:\.\d+)?\s*[GMKT]B)\b/i);
        const size = sizeMatch ? sizeMatch[1] : '';
        const sizeGB = parseSizeToGB(size);

        const providerMatch = rawTitle.match(/(?:\u2699\uFE0F|\u2699)\s*([^\n\r]+)/);
        const provider = providerMatch ? providerMatch[1].trim() : 'Torrentio';

        const isSeriesFalsePositive = /\bS\d{1,2}E\d{1,2}\b|\btemporada\s*\d+|\bseason\s*\d+/i.test(`${firstLine} ${filename}`);
        const is3D = /\b(3d|hsbs|half[\-\s]?sbs)\b/i.test(fullText);

        const hasNestedVideoPath = lines.length >= 2
            && /\.(mkv|mp4|avi|mov|ts|wmv)$/i.test(lines[1])
            && !firstLine.includes(lines[1]);
        const rootHasMovieYear = year ? new RegExp(`\\b${year}\\b`).test(firstLine) : true;
        const isMultiMoviePack = (fileIdx !== undefined && fileIdx >= 8)
            || (hasNestedVideoPath && !rootHasMovieYear)
            || /\b(trilogia|tetralogia|quadrilogia|pentologia|hexalogia|cole[çc][ãa]o|collection|saga\s*completa|anthology|universo\s*marvel|mcu\s*completa)\b/i.test(firstLine);

        const textForMatch = normalizeText(`${firstLine} ${filename}`);
        const hasTitleMatch = targetWords.size === 0 || [...targetWords].some(w => textForMatch.includes(w));

        let score = 0;

        // 1. Elimina/penaliza fortemente séries infiltradas ou filmes errados
        if (isSeriesFalsePositive) score -= 60000;
        if (!hasTitleMatch) score -= 35000;
        if (isCam) score -= 30000;
        if (is3D) score -= 8000;

        // 2. Prioridade máxima para torrents de filme único (evita baixar pack multi-filme)
        if (!isMultiMoviePack) {
            score += 30000;
        } else {
            score -= 8000;
        }

        // 3. Prioridade de idioma (PT-BR Dublado / Dual > Legenda PT > Original)
        if (audioPreference === 'pt-br') {
            if (isDubbed) score += 12000;
            else if (isPt) score += 6000;
        } else {
            if (isPt) score += 1500;
        }

        // 4. Qualidade conforme preferência do usuário
        const pref = String(preferredQuality || '1080p').toLowerCase();
        if (pref === '4k' || pref === '2160p') {
            if (quality === '4K UHD') score += 4500;
            else if (quality === '1080p Full HD') score += 2500;
            else if (quality === '720p HD') score += 1000;
            if (sizeGB !== null && sizeGB > 45) score -= 2000;
        } else if (pref === '720p') {
            if (quality === '720p HD') score += 4500;
            else if (quality === '1080p Full HD') score += 2500;
            else if (quality === '4K UHD') score += 600;
        } else {
            // Padrão 1080p equilibrado (boa qualidade e tamanho razoável para baixar franquia inteira)
            if (quality === '1080p Full HD') score += 4000;
            else if (quality === '4K UHD') score += 1800;
            else if (quality === '720p HD') score += 1500;
            else if (quality === '480p SD') score += 300;
            if (sizeGB !== null && sizeGB > 22) score -= 3500;
        }

        // 5. Tipo de release e saúde (seeders)
        const lowerRel = `${filename} ${rawTitle}`.toLowerCase();
        if (/bluray|bdrip|remux/i.test(lowerRel)) score += 400;
        else if (/web-dl|webdl/i.test(lowerRel)) score += 350;
        else if (/webrip/i.test(lowerRel)) score += 200;

        if (seeders === 0) {
            score -= 4000;
        } else {
            score += Math.min(seeders, 500) * 4;
        }

        const streamTrackers = [];
        if (Array.isArray(s.sources)) {
            s.sources.forEach(src => {
                if (typeof src === 'string' && src.startsWith('tracker:')) {
                    streamTrackers.push(src.replace(/^tracker:/, ''));
                }
            });
        }

        const magnetUri = buildMagnetFn
            ? buildMagnetFn(hash, filename, streamTrackers)
            : `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(filename || title || 'Filme')}`;

        candidates.push({
            infoHash: hash,
            quality,
            audio: isDubbed ? 'Dublado / Dual Áudio' : (isPt ? 'Legenda PT-BR' : 'Áudio Original / Legenda'),
            isPortuguese: isPt,
            isDubbed,
            isCam,
            isMultiMoviePack,
            fileIdx,
            seeders,
            size,
            provider,
            filename,
            magnetUri,
            score
        });
    }

    candidates.sort((a, b) => b.score - a.score);
    return candidates;
}

export function selectBestFranchiseMovieStream(rawStreams = [], options = {}) {
    const ranked = rankFranchiseMovieStreams(rawStreams, options);
    return ranked[0] || null;
}
