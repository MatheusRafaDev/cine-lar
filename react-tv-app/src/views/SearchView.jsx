import React, { useState, useEffect, useCallback, useRef } from 'react';
import { searchMovies, getTrendingMovies, getFranchises } from '../services/api';
import { MovieCard } from '../components/MovieCard';
import { ServerStatusPanel } from '../components/StatusStatePanel';

export const KEYBOARD_ROWS = [
  ['A', 'B', 'C', 'D', 'E', 'F', 'G', '1', '2', '3'],
  ['H', 'I', 'J', 'K', 'L', 'M', 'N', '4', '5', '6'],
  ['O', 'P', 'Q', 'R', 'S', 'T', 'U', '7', '8', '9'],
  ['V', 'W', 'X', 'Y', 'Z', 'ESPAÇO', 'APAGAR', 'LIMPAR', '0']
];

export function SearchView({
  activeZone,
  searchRowIndex,
  searchColIndex,
  resultsColIndex,
  onSelectMovie,
  searchActionRef,
  serverStatus = 'checking',
  onRetryConnection,
  enrichMovie
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const debounceTimerRef = useRef(null);
  const searchSeqRef = useRef(0);

  // Carrega sugestões iniciais populares quando a tela abre
  useEffect(() => {
    if (serverStatus !== 'online') {
      setResults([]);
      return;
    }
    getTrendingMovies().then(movies => {
      if (movies && movies.length > 0) {
        setResults(movies.slice(0, 18));
      }
    });
  }, [serverStatus]);

  const performSearch = useCallback(async (q) => {
    const seq = ++searchSeqRef.current;
    if (serverStatus !== 'online') {
      setResults([]);
      setLoading(false);
      return;
    }
    if (!q || !q.trim()) {
      setLoading(true);
      try {
        const trending = await getTrendingMovies();
        if (searchSeqRef.current === seq) {
          setResults(trending.slice(0, 18));
        }
      } catch (_) {
      } finally {
        if (searchSeqRef.current === seq) setLoading(false);
      }
      return;
    }
    setLoading(true);
    try {
      const [movieRes, franchiseRes] = await Promise.all([
        searchMovies(q),
        getFranchises({ q })
      ]);
      if (searchSeqRef.current === seq) {
        setResults([...(franchiseRes || []).slice(0, 6), ...(movieRes || [])]);
      }
    } catch (_) {
      if (searchSeqRef.current === seq) {
        setResults([]);
      }
    } finally {
      if (searchSeqRef.current === seq) {
        setLoading(false);
      }
    }
  }, [serverStatus]);

  const handleKeyPress = useCallback((k) => {
    setQuery(prev => {
      let next = prev;
      if (k === 'ESPAÇO') {
        next = prev + ' ';
      } else if (k === 'APAGAR') {
        next = prev.slice(0, -1);
      } else if (k === 'LIMPAR') {
        next = '';
      } else {
        next = prev + k;
      }

      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = setTimeout(() => {
        performSearch(next);
      }, 350);

      return next;
    });
  }, [performSearch]);

  // Vincula ref de ações para o controlador espacial no App.jsx
  useEffect(() => {
    if (searchActionRef) {
      searchActionRef.current = {
        pressKey: (r, c) => {
          const row = KEYBOARD_ROWS[r];
          if (row && row[c]) {
            handleKeyPress(row[c]);
          }
        },
        typeDirect: (char) => {
          handleKeyPress(char);
        },
        selectResult: (colIdx) => {
          if (results && results[colIdx]) {
            const raw = results[colIdx];
            onSelectMovie(enrichMovie ? enrichMovie(raw) : raw);
          }
        },
        getResultsCount: () => (results ? results.length : 0),
        getResult: (colIdx) => {
          if (results && results[colIdx]) {
            const raw = results[colIdx];
            return enrichMovie ? enrichMovie(raw) : raw;
          }
          return null;
        }
      };
    }
  }, [searchActionRef, handleKeyPress, results, onSelectMovie, enrichMovie]);

  useEffect(() => () => clearTimeout(debounceTimerRef.current), []);

  const isKeyboardFocused = activeZone === 'search-keyboard';
  const isResultsFocused = activeZone === 'search-results';

  return (
    <div className="tv-view-container tv-search-view" style={{ paddingTop: '90px' }}>
      <div className="tv-search-header-box">
        <h1 className="tv-page-title">Buscar Filmes e Séries</h1>

        <div className="tv-search-bar-wrap">
          <span className="material-icons" style={{ fontSize: '28px', color: 'var(--text-muted)' }}>search</span>
          <div className="tv-search-input-mock">
            {query ? (
              query
            ) : (
              <span style={{ color: 'var(--text-subtle)' }}>Digite o nome do filme usando o controle remoto...</span>
            )}
          </div>
          {loading && <div className="tv-search-spinner" />}
        </div>
      </div>

      <div className="tv-search-body">
        {/* Teclado Virtual 10-Foot UI */}
        <div className="tv-keyboard-container">
          {KEYBOARD_ROWS.map((row, rIdx) => (
            <div key={rIdx} className="tv-keyboard-row">
              {row.map((k, cIdx) => {
                const isKeyFocused = isKeyboardFocused && searchRowIndex === rIdx && searchColIndex === cIdx;
                const isAction = k === 'ESPAÇO' || k === 'APAGAR' || k === 'LIMPAR';
                return (
                  <button
                    key={k}
                    type="button"
                    className={`tv-key-btn ${isAction ? 'tv-key-action' : ''} ${isKeyFocused ? 'focused' : ''}`}
                    onClick={() => handleKeyPress(k)}
                  >
                    {k === 'APAGAR' ? (
                      <span className="material-icons" style={{ fontSize: '18px' }}>backspace</span>
                    ) : (
                      k
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </div>

        {/* Resultados da Busca */}
        <div className="tv-search-results-section">
          <div className="tv-row-title-box" style={{ marginBottom: '16px' }}>
            <h2 className="tv-row-title">
              {query ? `Resultados para "${query}"` : 'Sugestões Populares'}
            </h2>
            <span className="tv-row-count">{results.length} títulos</span>
          </div>

          {results.length === 0 && serverStatus !== 'online' ? (
            <ServerStatusPanel
              status={serverStatus}
              title="Busca indisponível"
              message="Conecte-se ao servidor para pesquisar filmes e séries."
              onRetry={onRetryConnection}
              isFocused={isResultsFocused && resultsColIndex === 0}
            />
          ) : results.length === 0 ? (
            <div className="tv-search-empty">
              {loading
                ? 'Buscando títulos…'
                : query
                  ? 'Nenhum filme ou série encontrado para esta pesquisa.'
                  : 'Nenhuma sugestão disponível no momento.'}
            </div>
          ) : (
            <div className="tv-search-results-grid">
              {results.map((rawMovie, idx) => {
                const isCardFocused = isResultsFocused && resultsColIndex === idx;
                const movie = enrichMovie ? enrichMovie(rawMovie) : rawMovie;
                return (
                  <MovieCard
                    key={movie.id || movie.imdbId || idx}
                    movie={movie}
                    isFocused={isCardFocused}
                    onSelect={onSelectMovie}
                    onContextMenu={onSelectMovie}
                  />
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
export default SearchView;
