/**
 * Urban Intelligence Frontend Integration
 * Hook and utilities for connecting React frontend to backend
 */

/**
 * useUrbanData Hook
 * Fetches urban intelligence data for a location
 * 
 * Usage:
 * const { data, loading, error } = useUrbanData(lat, lng);
 */
export const useUrbanData = (lat, lng, options = {}) => {
  const [data, setData] = React.useState(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState(null);

  React.useEffect(() => {
    if (!lat || !lng) return;

    const fetchData = async () => {
      setLoading(true);
      setError(null);

      try {
        const params = new URLSearchParams({
          lat,
          lng,
          radius: options.radius || 5000,
          include_predictions: options.include_predictions !== false
        });

        const response = await fetch(
          `http://localhost:5000/api/city?${params}`,
          {
            method: 'GET',
            headers: { 'Content-Type': 'application/json' }
          }
        );

        if (!response.ok) throw new Error(`API error: ${response.status}`);

        const result = await response.json();
        setData(result);
      } catch (err) {
        console.error('❌ Error fetching urban data:', err);
        setError(err.message);
      } finally {
        setLoading(false);
      }
    };

    fetchData();
  }, [lat, lng, options.radius, options.include_predictions]);

  return { data, loading, error };
};

/**
 * compareLocations
 * Compare multiple locations
 * 
 * Usage:
 * const result = await compareLocations([
 *   { lat: 28.7041, lng: 77.1025 },
 *   { lat: 13.0827, lng: 80.2707 }
 * ]);
 */
export const compareLocations = async (locations) => {
  try {
    const response = await fetch('http://localhost:5000/api/city/compare', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ locations })
    });

    if (!response.ok) throw new Error(`API error: ${response.status}`);
    return await response.json();
  } catch (err) {
    console.error('❌ Error comparing locations:', err);
    throw err;
  }
};

/**
 * analyzeCustomLocation
 * Analyze a location with custom parameters
 * 
 * Usage:
 * const result = await analyzeCustomLocation(28.7041, 77.1025, {
 *   temperature: 30,
 *   aqi: 150
 * });
 */
export const analyzeCustomLocation = async (lat, lng, customData = {}) => {
  try {
    const response = await fetch('http://localhost:5000/api/city/analyze-custom', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        lat,
        lng,
        custom_features: customData
      })
    });

    if (!response.ok) throw new Error(`API error: ${response.status}`);
    return await response.json();
  } catch (err) {
    console.error('❌ Error analyzing location:', err);
    throw err;
  }
};

/**
 * getHealthCheck
 * Check if backend is running
 */
export const getHealthCheck = async () => {
  try {
    const response = await fetch('http://localhost:5000/api/city/health');
    if (!response.ok) throw new Error('Health check failed');
    return await response.json();
  } catch (err) {
    console.error('❌ Backend health check failed:', err);
    return null;
  }
};

/**
 * Create a Map Integration Component
 * 
 * Usage in your MapView:
 * <UrbanDataOverlay data={urbanData} scores={urbanData?.scores} />
 */
const UrbanDataOverlay = ({ data, scores }) => {
  if (!data) return null;

  return (
    <div className="urban-data-overlay p-4 bg-white bg-opacity-90 rounded-lg max-w-md">
      {/* Location Info */}
      <div className="mb-4">
        <h3 className="text-lg font-bold">{data?.location?.city}</h3>
        <p className="text-sm text-gray-600">
          {data?.location?.state}, {data?.location?.country}
        </p>
        <p className="text-xs text-gray-500">
          Lat: {data?.location?.coordinates?.[0]?.toFixed(4)}, 
          Lng: {data?.location?.coordinates?.[1]?.toFixed(4)}
        </p>
      </div>

      {/* Key Metrics */}
      <div className="mb-4 grid grid-cols-2 gap-2">
        <MetricCard label="Livability" value={scores?.livability} />
        <MetricCard label="Environment" value={scores?.environment} />
        <MetricCard label="Healthcare" value={scores?.healthcare} />
        <MetricCard label="Growth" value={scores?.growth_probability} />
      </div>

      {/* Data Sources */}
      <div className="text-xs text-gray-500 mb-2">
        <p>Data Sources:</p>
        <ul>
          <li>• AQI: {data?.metadata?.data_sources?.aqi}</li>
          <li>• Weather: {data?.metadata?.data_sources?.weather}</li>
          <li>• Infrastructure: {data?.metadata?.data_sources?.infrastructure}</li>
        </ul>
      </div>

      {/* Timestamp */}
      <p className="text-xs text-gray-400">
        Updated: {new Date(data?.metadata?.timestamp).toLocaleString()}
      </p>
    </div>
  );
};

/**
 * Metric Card Component
 */
const MetricCard = ({ label, value }) => {
  const getColor = (val) => {
    if (val >= 80) return 'text-green-600';
    if (val >= 60) return 'text-yellow-600';
    if (val >= 40) return 'text-orange-600';
    return 'text-red-600';
  };

  return (
    <div className="bg-gray-100 p-2 rounded">
      <p className="text-xs text-gray-600">{label}</p>
      <p className={`text-lg font-bold ${getColor(value)}`}>{value?.toFixed(1)}</p>
    </div>
  );
};

/**
 * Integration with Backend API
 * 
 * Add to your API configuration:
 */
const API_CONFIG = {
  baseURL: process.env.REACT_APP_BACKEND_URL || 'http://localhost:5000',
  timeout: 10000,
  headers: {
    'Content-Type': 'application/json'
  }
};

/**
 * Axios-like wrapper for API calls
 */
const apiClient = {
  async get(endpoint, config = {}) {
    const response = await fetch(`${API_CONFIG.baseURL}${endpoint}`, {
      method: 'GET',
      ...API_CONFIG,
      ...config
    });
    if (!response.ok) throw new Error(`API error: ${response.status}`);
    return response.json();
  },

  async post(endpoint, data, config = {}) {
    const response = await fetch(`${API_CONFIG.baseURL}${endpoint}`, {
      method: 'POST',
      ...API_CONFIG,
      ...config,
      body: JSON.stringify(data)
    });
    if (!response.ok) throw new Error(`API error: ${response.status}`);
    return response.json();
  }
};

/**
 * Integration with MapView Component
 * 
 * In your MapView.jsx:
 */
const MapViewIntegration = () => {
  const [selectedLat, setSelectedLat] = React.useState(null);
  const [selectedLng, setSelectedLng] = React.useState(null);
  const { data: urbanData, loading, error } = useUrbanData(selectedLat, selectedLng);

  const handleMapClick = (e) => {
    setSelectedLat(e.lngLat.lat);
    setSelectedLng(e.lngLat.lng);
  };

  return (
    <div>
      {/* Map component */}
      <MapComponent onClick={handleMapClick} />

      {/* Data Overlay */}
      {loading && <div>Loading urban data...</div>}
      {error && <div className="text-red-500">Error: {error}</div>}
      {urbanData && <UrbanDataOverlay data={urbanData} scores={urbanData.scores} />}

      {/* Insights Panel */}
      {urbanData?.insights && (
        <div className="p-4 bg-blue-50 rounded-lg">
          <h4 className="font-bold mb-2">AI Insights</h4>
          <ul className="text-sm space-y-1">
            {urbanData.insights.insights?.map((insight, i) => (
              <li key={i}>• {insight}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};

export default {
  useUrbanData,
  compareLocations,
  analyzeCustomLocation,
  getHealthCheck,
  UrbanDataOverlay,
  MetricCard,
  apiClient,
  API_CONFIG
};
