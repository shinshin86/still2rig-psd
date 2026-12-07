export function wrapXmpElements(...elements) {
  return '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="">' +
    elements.join('') + '</rdf:Description></rdf:RDF></x:xmpmeta>';
}

// Escape the three XML-sensitive characters inside the JSON itself, so old
// readers can still JSON.parse the text directly.
export function xmpJson(value) {
  return JSON.stringify(value).replace(/[&<>]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}
