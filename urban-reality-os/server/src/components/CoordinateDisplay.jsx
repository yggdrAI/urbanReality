import { useEffect, useState } from "react";

export default function CoordinateDisplay({ mapRef }) {
  const [coordinates, setCoordinates] = useState(null);
  const [region, setRegion] = useState("Coordinates");

  useEffect(() => {
    if (!mapRef.current) return;

    const map = mapRef.current;

    const updateCoordinates = async (e) => {
      const { lng, lat } = e.lngLat;
      setCoordinates({ lat: lat.toFixed(4), lng: lng.toFixed(4) });

      // Update region (simplified - in real app you'd use reverse geocoding)
      if (lat >= 28.4 && lat <= 28.8 && lng >= 76.8 && lng <= 77.4) {
        setRegion("Delhi NCR");
      } else {
        setRegion("Coordinates");
      }
    };

    map.on("mousemove", updateCoordinates);

    // Set initial coordinates
    const center = () => updateCoordinates({lngLat:map.getCenter()});
    center();
    map.on("moveend", center);
    return () => {
      map.off("moveend", center);
      map.off("mousemove", updateCoordinates);
    };
  }, [mapRef]);

  return coordinates && <output className="os-coordinates"><b>{region}</b> {coordinates.lat}° &nbsp; {coordinates.lng}°</output>;
}
